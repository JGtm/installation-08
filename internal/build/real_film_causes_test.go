// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestKillCausesOfDocumentOnRealFilm — on a real film, the killCauses key the build writes
// (names resolved through the film's death feed) and the one KillCausesOfDocument gives from the
// killsource decode and the published document (names resolved through the roster) are the same
// JSON. It runs only behind the environment of TestDecodeRealFilm (IT3D_FILM_DIR,
// IT3D_CATALOG_PATH, IT3D_MAP_NAME).
func TestKillCausesOfDocumentOnRealFilm(t *testing.T) {
	dir := os.Getenv("IT3D_FILM_DIR")
	catalogPath := os.Getenv("IT3D_CATALOG_PATH")
	if dir == "" || catalogPath == "" {
		t.Skip("IT3D_FILM_DIR and IT3D_CATALOG_PATH not set: no film to decode")
	}
	mapName := os.Getenv("IT3D_MAP_NAME")
	if mapName == "" {
		mapName = "Live Fire"
	}
	matchID := filepath.Base(dir)
	in := Input{ChunkDir: dir, CatalogPath: catalogPath, MapName: mapName, MatchID: matchID, TitleSlug: "halo_infinite"}
	if manifest := filepath.Join(filepath.Dir(dir), filepath.Base(dir)+".json"); fileExists(manifest) {
		in.ManifestPath = manifest
	}
	ctx := context.Background()
	doc, _, err := Build(ctx, in)
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	// The same killsource decode the build ran, read again for the document-side resolution.
	entry, err := resolveMapEntry(in)
	if err != nil {
		t.Fatal(err)
	}
	film, _ := loadFilm(ctx, in, resolveMatchID(in))
	if film == nil {
		t.Fatal("film not loadable")
	}
	res := decodeKills(ctx, matchID, film, entry)
	if res == nil {
		t.Fatal("no killsource decode")
	}
	got := KillCausesOfDocument(res, doc.ReplayDocument)
	t.Logf("causes: build=%d document=%d kills=%d", len(doc.KillCauses), len(got), len(res.Kills))
	if len(doc.KillCauses) == 0 {
		t.Fatal("the build wrote no cause: the film proves nothing")
	}
	want, err := json.Marshal(doc.KillCauses)
	if err != nil {
		t.Fatal(err)
	}
	have, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if string(want) != string(have) {
		t.Fatalf("killCauses differ:\n build:    %s\n document: %s", want, have)
	}
}
