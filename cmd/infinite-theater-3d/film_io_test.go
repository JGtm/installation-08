// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"bytes"
	"encoding/binary"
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
