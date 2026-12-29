// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/spartanpieces"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// TestMatchOfAnotherDecoderOpens — a match the last version decoded, whose film is no longer there,
// opens on that version's document; it is never taken for this decoder's own, whatever its number.
func TestMatchOfAnotherDecoderOpens(t *testing.T) {
	for _, sv := range []int{replay.SchemaVersion - 20, replay.SchemaVersion} {
		root, err := store.New(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		if err := root.SaveMatchMeta("abc", store.Match{MatchID: "abc", MapName: "M", ImportedAt: "2026-01-01T00:00:00Z"}); err != nil {
			t.Fatal(err)
		}
		doc, _ := json.Marshal(map[string]any{"schemaVersion": sv, "matchId": "abc"})
		own, _ := root.MatchReplayWritePath("abc")
		if err := root.WriteFile(filepath.Join(filepath.Dir(own), "replay.0123456789.json.gz"), gzipJSON(t, doc)); err != nil {
			t.Fatal(err)
		}
		if recodeReady(root, "abc") {
			t.Fatalf("schema %d: another decoder's document counts as current", sv)
		}
		jobs, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
			return meshjobs.BuildResult{}, errors.New("no film")
		}, "", jobModuleReadyFor(root))
		if err != nil {
			t.Fatal(err)
		}
		rec := get(t, newTestHandlers(root, jobs), "/api/matches/abc/replay", nil)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), fmt.Sprintf(`"schemaVersion":%d`, sv)) {
			t.Fatalf("schema %d: replay = %d %.200s", sv, rec.Code, rec.Body.String())
		}
	}
}

// TestMapOpensAsItWasWhenItsRebuildFails — a map in an older build format whose rebuild fails is
// answered ready, and its file served; a map that was never built stays failed.
func TestMapOpensAsItWasWhenItsRebuildFails(t *testing.T) {
	root := meshTestStore(t)
	path, err := root.MeshPath("moda", meshjobs.QualityStandard)
	if err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile(path, []byte("glTF")); err != nil { // no build format in it: outdated
		t.Fatal(err)
	}
	jobs, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
		return meshjobs.BuildResult{}, errors.New("game not found")
	}, "", func(module string) bool { return jobModuleReady(root, module) })
	if err != nil {
		t.Fatal(err)
	}
	jobs.SetOutdated(func(module string) bool { return jobModuleOutdated(root, module) })
	jobs.Start()
	t.Cleanup(func() { jobs.Stop(2 * time.Second) })
	h := newTestHandlers(root, jobs)
	if rec := get(t, h, "/api/matches/abc/mesh/state", nil); !strings.Contains(rec.Body.String(), `"outdated"`) {
		t.Fatalf("before the rebuild: %s", rec.Body.String())
	}
	postMesh(t, h, "/api/matches/abc/mesh/build", nil)
	waitMeshReady(t, h, "/api/matches/abc/mesh/state")
	if s := jobs.Snapshot("moda"); s.State != meshjobs.StateFailed {
		t.Fatalf("the runner forgot the failure: %s", s.State)
	}
	if rec := get(t, h, "/api/matches/abc/mesh.glb", nil); rec.Code != http.StatusOK || rec.Body.String() != "glTF" {
		t.Fatalf("old map = %d %.80s", rec.Code, rec.Body.String())
	}
	postMesh(t, h, "/api/matches/def/mesh/build", nil)
	body := ""
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end) && !strings.Contains(body, `"failed"`); time.Sleep(5 * time.Millisecond) {
		body = get(t, h, "/api/matches/def/mesh/state", nil).Body.String()
	}
	if !strings.Contains(body, `"failed"`) || !strings.Contains(body, "game not found") {
		t.Fatalf("a map never built: %s", body)
	}
}

// TestForgeMapOfAnOlderNameOpens — a Forge map's file is named by its own revision too: the one release
// 0.2.11 named opens, by the address the page asks for, when this build cannot make its own.
func TestForgeMapOfAnOlderNameOpens(t *testing.T) {
	root := meshTestStore(t)
	const id, asset = "aaaa0000-0000-4000-8000-000000000071", "aaaa0000-0000-4000-8000-0000000000f1"
	if err := root.SaveMatchMeta(id, store.Match{MatchID: id, MapModule: "fo11_blank", MapAssetID: asset}); err != nil {
		t.Fatal(err)
	}
	stats := `{"MatchInfo":{"MapVariant":{"AssetId":"` + asset + `","VersionId":"v2"}}}`
	if err := root.WriteFile(variantPath(root, id, "stats-full.json"), []byte(stats)); err != nil {
		t.Fatal(err)
	}
	built := func(rev, version, body string) {
		t.Helper()
		p, err := root.MeshPath(forgeMeshKeyAt(rev, asset, version), meshjobs.QualityStandard)
		if err != nil {
			t.Fatal(err)
		}
		if err := root.WriteFile(p, []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	jobs, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
		return meshjobs.BuildResult{}, errors.New("game not found")
	}, "", func(module string) bool { return jobModuleReady(root, module) })
	if err != nil {
		t.Fatal(err)
	}
	jobs.SetOutdated(func(module string) bool { return jobModuleOutdated(root, module) })
	jobs.Start()
	t.Cleanup(func() { jobs.Stop(2 * time.Second) })
	h := newTestHandlers(root, jobs)
	at := "/api/matches/" + id + "/mesh"
	built("fgate2", "v1", "another version of the map")
	postMesh(t, h, at+"/build", nil)
	body := ""
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end) && !strings.Contains(body, `"failed"`); time.Sleep(5 * time.Millisecond) {
		body = get(t, h, at+"/state", nil).Body.String()
	}
	if !strings.Contains(body, `"failed"`) {
		t.Fatalf("with no build of this version: %s", body)
	}
	built("fgate1", "v2", "older")
	built("fgate2", "v2", "last")
	if body = get(t, h, at+"/state", nil).Body.String(); !strings.Contains(body, `"ready"`) {
		t.Fatalf("with the last release's map: %s", body)
	}
	var file struct{ Path string }
	if err := json.Unmarshal(get(t, h, at+"/file", nil).Body.Bytes(), &file); err != nil {
		t.Fatal(err)
	}
	for _, route := range []string{at + ".glb", file.Path} {
		if rec := get(t, h, route, nil); rec.Code != http.StatusOK || rec.Body.String() != "last" {
			t.Fatalf("%s = %d %.80s", route, rec.Code, rec.Body.String())
		}
	}
	if rec := put(t, h, at+"/bvh", []byte("rays")); rec.Code != http.StatusOK {
		t.Fatalf("store the old map's ray index = %d %s", rec.Code, rec.Body.String())
	}
	if rec := get(t, h, at+"/bvh", nil); rec.Code != http.StatusOK || rec.Body.String() != "rays" {
		t.Fatalf("the old map's ray index = %d %.80s", rec.Code, rec.Body.String())
	}
	built(forgeMeshRevision, "v2", "own")
	if rec := get(t, h, at+".glb", nil); rec.Body.String() != "own" {
		t.Fatalf("once this version's map is there: %.80s", rec.Body.String())
	}
}

// TestLastVersionsWeaponsAreServedUntilThisOnesAreBuilt — the index and the models come from the old
// library, which still counts as not built.
func TestLastVersionsWeaponsAreServedUntilThisOnesAreBuilt(t *testing.T) {
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := newTestHandlers(root, nil)
	old := filepath.Join(root.Dir(), weapons.LibraryName)
	write := func(path, body string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	index := fmt.Sprintf(`{"schema":%d}`, weapons.SchemaCurrent-61)
	write(filepath.Join(old, "index.json"), index)
	write(filepath.Join(old, "spartan.glb"), "old body")
	if rec := get(t, h, "/api/weapons", nil); rec.Code != http.StatusOK || rec.Body.String() != index {
		t.Fatalf("index = %d %s", rec.Code, rec.Body.String())
	}
	if rec := get(t, h, "/api/weapons/spartan.glb", nil); rec.Code != http.StatusOK || rec.Body.String() != "old body" {
		t.Fatalf("model = %d %s", rec.Code, rec.Body.String())
	}
	if jobModuleReady(root, meshjobs.JobWeapons) || jobModuleOutdated(root, meshjobs.JobWeapons) {
		t.Fatal("the last version's library counts as this one's")
	}
	own := weapons.LibraryBuildDir(root.Dir())
	write(filepath.Join(own, "index.json"), `{"schema":0}`)
	write(filepath.Join(own, "spartan.glb"), "new body")
	if rec := get(t, h, "/api/weapons/spartan.glb", nil); rec.Body.String() != "new body" {
		t.Fatalf("after its own build: %s", rec.Body.String())
	}
}

// TestLastVersionsImagesAreServed — the arms and the armor of release 0.2.11 name their images by 16
// digits; a model whose image is refused is drawn plain gray.
func TestLastVersionsImagesAreServed(t *testing.T) {
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := newTestHandlers(root, nil)
	for _, c := range []struct{ library, image string }{
		{firstperson.LibraryName, "texture-0fd2b2563e714d6c.ktx2"},
		{spartanpieces.LibraryName, "texture-0fd2b2563e714d6c.png"},
		{spartanpieces.LibraryName, "texture-0fd2b2563e714d6c.jpg"},
	} {
		dir := filepath.Join(root.Dir(), c.library)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		for name, body := range map[string]string{"index.json": `{"schema":1}`, c.image: "pixels"} {
			if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		rec := get(t, h, "/api/"+c.library+"/"+c.image, nil)
		if rec.Code != http.StatusOK || rec.Body.String() != "pixels" {
			t.Errorf("%s/%s = %d %s", c.library, c.image, rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("%s/%s kept for good (%q): its name does not name its bytes", c.library, c.image, got)
		}
	}
}
