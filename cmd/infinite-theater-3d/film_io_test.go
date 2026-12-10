// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/filmfile"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// filmPacket is one clear packet: type, payload size, timestamp, payload.
func filmPacket(typ int, ts uint64, payload []byte) []byte {
	b := make([]byte, 16+len(payload))
	binary.LittleEndian.PutUint16(b[0:], uint16(typ))
	binary.LittleEndian.PutUint32(b[4:], uint32(len(payload)))
	binary.LittleEndian.PutUint64(b[8:], ts)
	copy(b[16:], payload)
	return append(b, nil...)
}

// plainFilmBytes is a synthetic plain `.film` (zero header: no map asset id, like a plain film's).
func plainFilmBytes() []byte {
	body := append(make([]byte, filmfile.HeaderSize),
		bytes.Join([][]byte{filmPacket(1, 1000, []byte("s")), filmPacket(7, 2000, nil),
			filmPacket(9, 3000, []byte{0, 0, 0, 1}), filmPacket(7, 3001, nil)}, nil)...)
	marker := make([]byte, 16)
	binary.LittleEndian.PutUint16(marker[0:], 7)
	binary.LittleEndian.PutUint32(marker[4:], uint32(len(body)))
	return append(body, marker...)
}

// TestFilmExportImportRoundTrip: a stored match exported to a `.film` and imported into another
// store comes back with the same chunks, manifest and carried files, byte for byte, so the build
// reads the same inputs.
func TestFilmExportImportRoundTrip(t *testing.T) {
	src, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	const id = "0123abcd-0000-1111-2222-333344445555"
	files := map[string][]byte{
		"chunks/chunk_00.bin": bytes.Repeat([]byte{7}, 5000),
		"chunks/chunk_01.bin": bytes.Join([][]byte{filmPacket(1, 10, []byte("a")), filmPacket(7, 11, nil)}, nil),
		"chunks/chunk_02.bin": bytes.Join([][]byte{filmPacket(9, 90, []byte{1, 2, 3, 4}), filmPacket(7, 91, nil)}, nil),
		"manifest.json":       []byte(`{"chunks":[{"index":0,"chunk_type":1,"start_ms":0,"size_bytes":5000},{"index":1,"chunk_type":2,"start_ms":0,"size_bytes":34},{"index":2,"chunk_type":3,"start_ms":91698,"size_bytes":36}]}`),
		"stats.json":          []byte(`{"gameVariantName":"Ranked:Slayer"}`),
		"map.mvar":            []byte("mvar bytes"),
		"map-mode-pair.json":  []byte(`{"MapLink":{"AssetId":"x","PublicName":"Aquarius"}}`),
		"match.json":          []byte(`{"matchId":"` + id + `","mapName":"Aquarius","importedAt":"2026-12-01T20:00:00Z"}`),
		// Each player's armor and the game variant folder (fake xuids).
		"customization/1000000000000001.json":    []byte(`{"ArmorCores":{"ArmorCores":[{"CoreId":"a"}]}}`),
		"customization/1000000000000002.json":    []byte(`{"ArmorCores":{"ArmorCores":[{"CoreId":"b"}]}}`),
		"gamevariant/manifest.json":              []byte(`{"AssetId":"g1"}`),
		"gamevariant/settings.bin":               {0, 1, 2, 3, 0xff},
		"gamevariant/engine/engine-settings.bin": []byte("engine-settings"),
	}
	for name, data := range files {
		p := filepath.Join(src.MatchesDir(), id, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if got := defaultFilmName(src, id); got == "" || bytes.Contains([]byte(got), []byte("/")) {
		t.Fatalf("default name %q", got)
	}
	out := filepath.Join(t.TempDir(), "x.film")
	if err := exportFilm(src, id, out); err != nil {
		t.Fatal(err)
	}
	p, err := prepareFilmImport(out, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if p.id != id || p.mapName != "" {
		t.Fatalf("import id %q map %q (the carried map variant resolves the map)", p.id, p.mapName)
	}
	dst, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := storeFilmImport(dst, p, nil); err != nil {
		t.Fatal(err)
	}
	for name, want := range files {
		if name == "match.json" {
			continue // written by the build, not copied
		}
		got, err := os.ReadFile(filepath.Join(dst.MatchesDir(), id, filepath.FromSlash(name)))
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("%s differs after the round trip (err %v)", name, err)
		}
	}
}

// TestFilmImportWithoutCarriedDirs: a film exported before customization/ and gamevariant/ were
// carried still imports, and leaves neither folder (each player falls back to the default armor).
func TestFilmImportWithoutCarriedDirs(t *testing.T) {
	const id = "0123abcd-0000-1111-2222-333344445556"
	chunks := []filmfile.Chunk{
		{Index: 0, Type: filmfile.ChunkTypeHeader, Data: bytes.Repeat([]byte{7}, 5000)},
		{Index: 1, Type: filmfile.ChunkTypeReplication, Data: bytes.Join([][]byte{filmPacket(1, 10, []byte("a")), filmPacket(7, 11, nil)}, nil)},
		{Index: 2, Type: filmfile.ChunkTypeFinal, Data: bytes.Join([][]byte{filmPacket(9, 90, []byte{1, 2, 3, 4}), filmPacket(7, 91, nil)}, nil)},
	}
	out := filepath.Join(t.TempDir(), "old.film")
	if err := filmfile.Write(out, chunks, map[string][]byte{
		"map.mvar":   []byte("mvar bytes"),
		"match.json": []byte(`{"matchId":"` + id + `","mapName":"Aquarius"}`),
	}); err != nil {
		t.Fatal(err)
	}
	p, err := prepareFilmImport(out, "", "")
	if err != nil {
		t.Fatal(err)
	}
	dst, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := storeFilmImport(dst, p, nil); err != nil {
		t.Fatal(err)
	}
	for _, dir := range carriedFilmDirs {
		if _, err := os.Stat(filepath.Join(dst.MatchesDir(), id, dir)); !os.IsNotExist(err) {
			t.Fatalf("%s/ exists after importing a film without it (err %v)", dir, err)
		}
	}
	if got, err := os.ReadFile(filepath.Join(dst.MatchesDir(), id, "map.mvar")); err != nil || string(got) != "mvar bytes" {
		t.Fatalf("map.mvar %q %v", got, err)
	}
}

// TestCarriedDirEntryUnsafeNames: a shared film's folder entries never write outside their folder.
func TestCarriedDirEntryUnsafeNames(t *testing.T) {
	if rel, ok := carriedDirEntry("customization/1000000000000001.json"); !ok || rel != filepath.Join("customization", "1000000000000001.json") {
		t.Fatalf("plain entry: %q %v", rel, ok)
	}
	if rel, ok := carriedDirEntry("gamevariant/engine/x.bin"); !ok || rel != filepath.Join("gamevariant", "engine", "x.bin") {
		t.Fatalf("nested entry: %q %v", rel, ok)
	}
	for _, name := range []string{
		"customization/", "customization/../stats.json", "gamevariant/../../x", "customization/a/../../b",
		`customization/..\x`, "customization//abs", "customization/C:/x", "stats.json", "customizationx/a",
	} {
		if rel, ok := carriedDirEntry(name); ok {
			t.Fatalf("%q accepted as %q", name, rel)
		}
	}
}

// TestImportCopiesCarriedDirs: the `import --chunks` path copies --customization and
// --gamevariant folders (nested files too) into the match folder byte for byte.
func TestImportCopiesCarriedDirs(t *testing.T) {
	src := t.TempDir()
	files := map[string][]byte{
		"chunks/chunk_00.bin":                    []byte("h"),
		"customization/1000000000000001.json":    []byte(`{"a":1}`),
		"gamevariant/manifest.json":              []byte(`{"AssetId":"g1"}`),
		"gamevariant/engine/engine-settings.bin": {9, 8, 7},
	}
	for name, data := range files {
		p := filepath.Join(src, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	f, err := parseImportFlags([]string{"--chunks", filepath.Join(src, "chunks"),
		"--customization", filepath.Join(src, "customization"), "--gamevariant", filepath.Join(src, "gamevariant")})
	if err != nil {
		t.Fatal(err)
	}
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	const id = "0123abcd-0000-1111-2222-333344445557"
	if err := copyFilmToStore(root, id, f); err != nil {
		t.Fatal(err)
	}
	for name, want := range files {
		got, err := os.ReadFile(filepath.Join(root.MatchesDir(), id, filepath.FromSlash(name)))
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("%s differs after import (err %v)", name, err)
		}
	}
}

// TestFilmImportMapAndID: a plain film takes its id and map from its server name; a renamed one
// gets a content id and asks for the map; a given map is used as is.
func TestFilmImportMapAndID(t *testing.T) {
	dir := t.TempDir()
	named := filepath.Join(dir, "asq_Slayer-Default_ctf_bazaar_6.10026.19225.0_bd8aaaf8-e00c-4c3e-8306-3100f3e22e77.film")
	plain := filepath.Join(dir, "my match.film")
	for _, p := range []string{named, plain} {
		if err := os.WriteFile(p, plainFilmBytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	p, err := prepareFilmImport(named, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if p.id != "bd8aaaf8-e00c-4c3e-8306-3100f3e22e77" || p.mapName == "" {
		t.Fatalf("named: id %q map %q", p.id, p.mapName)
	}
	_, err = prepareFilmImport(plain, "", "")
	fe, ok := err.(*filmImportError)
	if !ok || fe.Code != filmErrNeedsMap || len(fe.Maps) == 0 {
		t.Fatalf("plain: %v", err)
	}
	p, err = prepareFilmImport(plain, "", "Bazaar")
	if err != nil || p.mapName != "Bazaar" || !store.MatchIDValid(p.id) {
		t.Fatalf("plain with map: %+v %v", p.mapName, err)
	}
}

// TestFilmImportRouteErrors: the route's error codes, a cancelled dialog, and a job that lands
// in the fetch state as ready.
func TestFilmImportRouteErrors(t *testing.T) {
	root := newFakeStore(t)
	h := newTestHandlers(root, nil)
	dir := t.TempDir()
	junk := filepath.Join(dir, "junk.film")
	_ = os.WriteFile(junk, []byte("not a film"), 0o644)
	plain := filepath.Join(dir, "plain.film")
	_ = os.WriteFile(plain, plainFilmBytes(), 0o644)

	if code, out := storeRequest(t, h, "POST", "/api/films/import", map[string]string{"path": junk}); code != 400 || out["error"] != filmErrNotAFilm {
		t.Fatalf("junk: %d %v", code, out)
	}
	if code, out := storeRequest(t, h, "POST", "/api/films/import", map[string]string{"path": filepath.Join(dir, "absent.film")}); code != 400 || out["error"] != filmErrUnreadable {
		t.Fatalf("absent: %d %v", code, out)
	}
	if code, out := storeRequest(t, h, "POST", "/api/films/import", map[string]string{"path": plain}); code != 409 || out["error"] != filmErrNeedsMap || out["maps"] == nil {
		t.Fatalf("needs map: %d %v", code, out)
	}
	orig := pickFilmFile
	t.Cleanup(func() { pickFilmFile = orig })
	pickFilmFile = func(bool, string, string) (string, bool, error) { return "", false, nil }
	if _, out := storeRequest(t, h, "POST", "/api/films/import", nil); out["cancelled"] != true {
		t.Fatalf("cancelled: %v", out)
	}
	pickFilmFile = func(bool, string, string) (string, bool, error) {
		return "", false, errors.New("file dialog: Show 0x80070005")
	}
	if code, out := storeRequest(t, h, "POST", "/api/films/import", nil); code != 500 || out["error"] != filmErrDialog || len(out) != 1 {
		t.Fatalf("dialog failure: %d %v", code, out)
	}
	pickFilmFile = func(bool, string, string) (string, bool, error) { return "", false, nil }
	origBuild := buildImportedFilm
	t.Cleanup(func() { buildImportedFilm = origBuild })
	var builtMap string
	buildImportedFilm = func(_ *store.Root, _ string, mapName string) error { builtMap = mapName; return nil }
	code, out := storeRequest(t, h, "POST", "/api/films/import", map[string]string{"path": plain, "map": "Bazaar"})
	if code != 202 {
		t.Fatalf("import: %d %v", code, out)
	}
	id, _ := out["matchId"].(string)
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, st := storeRequest(t, h, "GET", "/api/matches/"+id+"/fetch/state", nil)
		if st["state"] == "ready" {
			break
		}
		if st["state"] == "failed" || time.Now().After(deadline) {
			t.Fatalf("state %v", st)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if builtMap != "Bazaar" {
		t.Fatalf("built with map %q", builtMap)
	}
	if code, out := storeRequest(t, h, "POST", "/api/matches/ffffffff-0000-0000-0000-000000000000/film/export", map[string]string{"path": filepath.Join(dir, "o.film")}); code != 404 {
		t.Fatalf("export unknown: %d %v", code, out)
	}
}
