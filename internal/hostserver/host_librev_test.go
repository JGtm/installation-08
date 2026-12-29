// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// The libraries, kept by builder revision with their shared images, count as libraries whatever the
// revision, and no removal touches them: every match reads them.
func TestRemovalsKeepTheSharedLibraries(t *testing.T) {
	x, root := storeHost(t)
	dir := root.Dir()
	shared := []string{
		filepath.Join(dir, "weapons", "r1", "index.json"),
		filepath.Join(dir, "weapons", "r2", "texture-"+strings.Repeat("a", 64)+".ktx2"),
		filepath.Join(weapons.WeaponModelDir(dir), "pair.glb"),
		filepath.Join(dir, "vehicles", "index.json"),
		filepath.Join(dir, "first-person", "r3", "rig.glb"),
		filepath.Join(dir, "spartan-pieces", "r4", "piece.glb"),
	}
	for _, p := range shared {
		writeBytes(t, p, 10)
	}
	register(t, root, storeMatchA, "moda", "mvar-a")
	writeBytes(t, filepath.Join(dir, "maps", "moda.glb"), 100)

	u, err := x.Usage()
	if err != nil {
		t.Fatal(err)
	}
	if u.Libraries != int64(10*len(shared)) {
		t.Fatalf("libraries: %d bytes, want %d", u.Libraries, 10*len(shared))
	}
	if _, err := x.RemoveMap("moda"); err != nil {
		t.Fatal(err)
	}
	if _, err := x.RemoveMatch(storeMatchA); err != nil {
		t.Fatal(err)
	}
	for _, p := range shared {
		if !exists(p) {
			t.Errorf("removed a library file: %s", p)
		}
	}
}

// A Forge map's mesh an older build named differently is that map's: measured with it and removed
// with it.
func TestOlderForgeMeshBelongsToItsMap(t *testing.T) {
	x, root := storeHost(t)
	meta := store.Match{MatchID: storeMatchA, MapName: "forge", MapModule: himap.CanevasSpace, MapAssetID: "asset"}
	// The map version comes from the match's stored stats.
	stats := `{"MatchInfo":{"MapVariant":{"AssetId":"asset","VersionId":"v1"}}}`
	if err := root.WriteFile(variantPath(root, storeMatchA, "stats-full.json"), []byte(stats)); err != nil {
		t.Fatal(err)
	}
	if err := root.SaveMatchMeta(storeMatchA, meta); err != nil {
		t.Fatal(err)
	}
	meta.MapAssetVersion = "v1"
	key := meshKeyOf(meta)
	old, err := root.MeshPath(meshKeyAt(meta, forgeRevisionsBefore[0]), meshjobs.QualityStandard)
	if err != nil {
		t.Fatal(err)
	}
	writeBytes(t, old, 300)

	u, err := x.Usage()
	if err != nil {
		t.Fatal(err)
	}
	if len(u.Maps) != 1 || u.Maps[0].MapKey != key || u.Maps[0].MapBytes != 300 {
		t.Fatalf("maps: %+v, want 300 bytes under %s", u.Maps, key)
	}
	freed, err := x.RemoveMap(key)
	if err != nil || freed != 300 || exists(old) {
		t.Fatalf("RemoveMap: freed %d, err %v, file there %v", freed, err, exists(old))
	}
}

// The host builds no per-match weapon models: the route the replay waits on answers at once, known
// and with nothing to build.
func TestHostWeaponModelBuildsHaveNothingToBuild(t *testing.T) {
	x := openTestHost(t, nil)
	register(t, x.h.root, storeMatchA, "moda", "mvar-a")
	if x.h.weaponModels != nil {
		t.Fatal("the host has a weapon model batcher")
	}
	w := httptest.NewRecorder()
	x.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/matches/"+storeMatchA+"/weapon-model-builds", nil))
	if got := strings.TrimSpace(w.Body.String()); w.Code != http.StatusOK || got != `{"known":true,"total":0,"done":0,"failed":0,"running":0}` {
		t.Fatalf("weapon-model-builds: %d %s", w.Code, got)
	}
	if exists(weapons.WeaponModelsRoot(x.h.root.Dir())) {
		t.Fatal("the route built weapon models")
	}
}
