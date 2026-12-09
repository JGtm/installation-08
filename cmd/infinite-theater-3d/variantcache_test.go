// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/mapmesh"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// variantCacheMatch stores a fetched match on a published map variant: summary, stats, the
// full stats naming the map variant, and the map variant file.
func variantCacheMatch(t *testing.T, root *store.Root, id, asset, version, mvar string) {
	t.Helper()
	if err := root.SaveMatchMeta(id, store.Match{MatchID: id, MapAssetID: asset, MapModule: "sgh_interlock", Build: "b"}); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		"stats.json":      `{"gameVariantName":"Ranked:Slayer","gameVariantCategory":6}`,
		"stats-full.json": `{"MatchInfo":{"MapVariant":{"AssetId":"` + asset + `","VersionId":"` + version + `"}}}`,
		"map.mvar":        mvar,
	}
	for name, data := range files {
		if err := root.WriteFile(variantPath(root, id, name), []byte(data)); err != nil {
			t.Fatal(err)
		}
	}
}

func currentVariantGLB(t *testing.T) []byte {
	t.Helper()
	return formatGLB(t, mapmesh.BuildFormat, false, map[string]any{mapmesh.VariantRevisionKey: mapmesh.VariantRevision})
}

// TestVariantLayerSharedAcrossMatches — two matches on the same map variant and mode resolve to
// one layer in the data directory's shared cache; the second match's build finds it built (no
// game install is needed) and nothing is written into either match folder.
func TestVariantLayerSharedAcrossMatches(t *testing.T) {
	root := meshTestStore(t)
	variantCacheMatch(t, root, "aaa1", "asset", "v1", "variant")
	variantCacheMatch(t, root, "bbb2", "asset", "v1", "variant")
	variantCacheMatch(t, root, "ccc3", "asset", "v2", "variant2")
	q := meshjobs.QualityHigh
	a, aBVH := variantLayerFiles(root, "aaa1", q)
	b, _ := variantLayerFiles(root, "bbb2", q)
	c, _ := variantLayerFiles(root, "ccc3", q)
	shared := filepath.Join(root.Dir(), "variant-cache", "shared")
	if a != b || filepath.Dir(a) != shared || a == c {
		t.Fatalf("layers: a=%s b=%s c=%s", a, b, c)
	}
	if aBVH != strings.TrimSuffix(a, ".glb")+".bvh" {
		t.Fatalf("sidecar %s does not sit beside %s", aBVH, a)
	}
	if dest := variantBuildDest(root, "bbb2", q); dest != a {
		t.Fatalf("build dest = %s, want the shared layer %s", dest, a)
	}
	if err := root.WriteFile(a, currentVariantGLB(t)); err != nil {
		t.Fatal(err)
	}
	if _, err := buildMatchVariant(context.Background(), root, "bbb2", "missing-game", a, q); err != nil {
		t.Fatalf("second match rebuilt the shared layer: %v", err)
	}
	if !jobModuleReady(root, variantJobKey("bbb2", q)) {
		t.Fatal("second match's layer not ready from the shared cache")
	}
	for _, id := range []string{"aaa1", "bbb2"} {
		if _, err := os.Stat(variantPath(root, id, variantGLBName(q))); !os.IsNotExist(err) {
			t.Fatalf("match %s folder got a layer file: %v", id, err)
		}
	}
	rec := get(t, newTestHandlers(root, nil), "/api/matches/bbb2/variant.glb?quality=high", nil)
	if rec.Code != 200 || rec.Body.Len() != len(currentVariantGLB(t)) {
		t.Fatalf("GET shared layer: %d, %d bytes", rec.Code, rec.Body.Len())
	}
}

// TestVariantLayerLegacyFolderFile — a match that still holds its own current layer (the old
// layout) opens from it while the cache has no entry, and from the cache once it has one; the
// old file is never touched.
func TestVariantLayerLegacyFolderFile(t *testing.T) {
	root := meshTestStore(t)
	variantCacheMatch(t, root, "aaa1", "asset", "v1", "variant")
	q := meshjobs.QualityHigh
	legacy := variantPath(root, "aaa1", variantGLBName(q))
	if err := root.WriteFile(legacy, currentVariantGLB(t)); err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile(variantPath(root, "aaa1", variantBVHName(q)), []byte("bvh")); err != nil {
		t.Fatal(err)
	}
	glb, bvh := variantLayerFiles(root, "aaa1", q)
	if glb != legacy || bvh != variantPath(root, "aaa1", variantBVHName(q)) {
		t.Fatalf("legacy match: %s, %s", glb, bvh)
	}
	if !jobModuleReady(root, variantJobKey("aaa1", q)) || jobModuleOutdated(root, variantJobKey("aaa1", q)) {
		t.Fatal("a current legacy layer must be ready without a build")
	}
	// Serving it adopted a copy into the shared cache (in the caller here: inBackground runs
	// synchronously in this package's tests), so the next open reads the cache.
	shared := variantBuildDest(root, "aaa1", q)
	if !glbVariantCurrent(shared) {
		t.Fatal("the legacy layer was not adopted into the shared cache")
	}
	if got, err := os.ReadFile(strings.TrimSuffix(shared, ".glb") + ".bvh"); err != nil || string(got) != "bvh" {
		t.Fatalf("the legacy ray index was not adopted: %q, %v", got, err)
	}
	if glb, _ = variantLayerFiles(root, "aaa1", q); glb != shared {
		t.Fatalf("with a cache entry: %s, want %s", glb, shared)
	}
	if _, err := os.Stat(legacy); err != nil {
		t.Fatalf("legacy file touched: %v", err)
	}

	// An outdated legacy file with no cache entry is reported as it is (outdated), and its
	// rebuild goes to the cache, not the match folder.
	variantCacheMatch(t, root, "bbb2", "asset", "v9", "variant9")
	old := variantPath(root, "bbb2", variantGLBName(q))
	writeGLBAt(t, old, mapmesh.BuildFormat-1, false)
	if glb, _ = variantLayerFiles(root, "bbb2", q); glb != old || !jobModuleOutdated(root, variantJobKey("bbb2", q)) {
		t.Fatalf("outdated legacy: %s", glb)
	}
	if dest := variantBuildDest(root, "bbb2", q); filepath.Dir(dest) != filepath.Join(root.Dir(), "variant-cache", "shared") {
		t.Fatalf("rebuild dest = %s", dest)
	}
}

// TestVariantLayerContentKey — a match with no published map variant version (an imported film:
// no stats) is keyed by its build inputs: the same map variant file shares, a different one
// does not, and a match with no map variant file keeps the match-folder path.
func TestVariantLayerContentKey(t *testing.T) {
	root := meshTestStore(t) // "abc" on moda, "def" on modb, no stats
	q := meshjobs.QualityHigh
	if got := variantBuildDest(root, "abc", q); got != variantPath(root, "abc", variantGLBName(q)) {
		t.Fatalf("no map variant file: %s", got)
	}
	for _, id := range []string{"abc", "def"} {
		if err := root.WriteFile(variantPath(root, id, "map.mvar"), []byte("same")); err != nil {
			t.Fatal(err)
		}
	}
	abc := variantBuildDest(root, "abc", q)
	if !strings.HasPrefix(filepath.Base(abc), "mvar-") || filepath.Dir(abc) != filepath.Join(root.Dir(), "variant-cache", "shared") {
		t.Fatalf("content key path: %s", abc)
	}
	if def := variantBuildDest(root, "def", q); def == abc {
		t.Fatal("a different map module shared the layer")
	}
	if p := contentVariantPath(root, "moda", "", q, []byte("other")); p == abc {
		t.Fatal("a different map variant file shared the layer")
	}
	if p := contentVariantPath(root, "moda", "", q, []byte("same")); p != abc {
		t.Fatalf("equal inputs: %s, want %s", p, abc)
	}
}
