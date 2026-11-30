// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// host_store_test.go — what the host measures and removes under its data folder: the space the
// maps, variant layers, shared textures and libraries take, the removal of one match or one map
// (never a file a running build may read, never a texture another layer names, never a path
// outside the folder), the cancellation of a match's builds and the state of the libraries. Every
// fixture is a small fake file in a temporary folder; no game, no build.

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/mapmesh"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// texName is the depot name of texture n.
func texName(n int) string { return fmt.Sprintf("texture-%032x.ktx2", n) }

// glbBytes is a GLB whose asset.extras carry `extras`, whose images name `images` as depot
// files, and whose binary chunk is binSize bytes.
func glbBytes(t *testing.T, extras map[string]any, images []string, binSize int) []byte {
	t.Helper()
	list := make([]any, 0, len(images))
	for _, name := range images {
		list = append(list, map[string]any{"uri": name})
	}
	doc := map[string]any{"asset": map[string]any{"version": "2.0", "extras": extras}, "images": list}
	js, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	for len(js)%4 != 0 {
		js = append(js, ' ')
	}
	le := binary.LittleEndian
	buf := le.AppendUint32(nil, 0x46546c67)
	buf = le.AppendUint32(buf, 2)
	buf = le.AppendUint32(buf, uint32(20+len(js)+8+binSize))
	buf = le.AppendUint32(buf, uint32(len(js)))
	buf = le.AppendUint32(buf, 0x4e4f534a)
	buf = append(buf, js...)
	buf = le.AppendUint32(buf, uint32(binSize))
	buf = le.AppendUint32(buf, 0x004e4942)
	return append(buf, make([]byte, binSize)...)
}

// layerGLBBytes is a variant layer in the current format that names the given depot images.
func layerGLBBytes(t *testing.T, binSize int, textures ...string) []byte {
	t.Helper()
	return glbBytes(t, map[string]any{
		mapmesh.BuildFormatKey: mapmesh.BuildFormat, mapmesh.VariantRevisionKey: mapmesh.VariantRevision,
	}, textures, binSize)
}

// mapGLBBytes is a map mesh in the current format.
func mapGLBBytes(t *testing.T, binSize int) []byte {
	t.Helper()
	return glbBytes(t, map[string]any{mapmesh.BuildFormatKey: mapmesh.BuildFormat}, nil, binSize)
}

// writeSized writes a file of n bytes (n at least the content's length) at path.
func writeSized(t *testing.T, path string, content []byte, n int) int64 {
	t.Helper()
	if len(content) < n {
		content = append(content, make([]byte, n-len(content))...)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
	return int64(len(content))
}

// sizeOf is the size of the file at path now.
func sizeOf(t *testing.T, path string) int64 {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Size()
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

// hostFixture is a data folder with a Host over it, and the sizes the fixtures wrote.
type hostFixture struct {
	t    *testing.T
	root *store.Root
	x    *Host

	mu      sync.Mutex
	rebuild map[string]bool // modules the runner reads as not ready although their files are
}

// newHostFixture opens a Host with no runner. The build revision is set so a layer's cache key
// is computable, and restored with the test.
func newHostFixture(t *testing.T) *hostFixture {
	t.Helper()
	setBuildRevision("host-store-test")
	t.Cleanup(func() { setBuildRevision("") })
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return &hostFixture{t: t, root: root, x: &Host{h: newTestHandlers(root, nil)}}
}

// withRunner gives the Host a runner whose readiness is read from disk like the real one, and
// whose builds wait until the returned release is called.
func (f *hostFixture) withRunner() (release func()) {
	f.t.Helper()
	gate := make(chan struct{})
	var once sync.Once
	build := func(ctx context.Context, module, game, out string) (meshjobs.BuildResult, error) {
		select {
		case <-ctx.Done():
			return meshjobs.BuildResult{}, ctx.Err()
		case <-gate:
		}
		return meshjobs.BuildResult{}, errors.New("not built in this test")
	}
	r, err := meshjobs.New(build, "", func(m string) bool {
		f.mu.Lock()
		defer f.mu.Unlock()
		return !f.rebuild[m] && jobModuleReady(f.root, m)
	})
	if err != nil {
		f.t.Fatal(err)
	}
	r.SetOutdated(func(m string) bool { return jobModuleOutdated(f.root, m) })
	r.Start()
	release = func() { once.Do(func() { close(gate) }) }
	f.t.Cleanup(func() {
		release()
		r.Stop(2 * time.Second)
	})
	f.x = &Host{h: newTestHandlers(f.root, r), jobs: r}
	return release
}

// forceBuild makes the runner build module although its files are on disk (a layer being
// rebuilt over its old file, as after an update).
func (f *hostFixture) forceBuild(module string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.rebuild == nil {
		f.rebuild = map[string]bool{}
	}
	f.rebuild[module] = true
}

// seedMap writes the map's mesh files (standard, high and the standard's ray index).
func (f *hostFixture) seedMap(key string) (size int64) {
	f.t.Helper()
	for _, q := range []meshjobs.Quality{meshjobs.QualityStandard, meshjobs.QualityHigh} {
		p, err := f.root.MeshPath(key, q)
		if err != nil {
			f.t.Fatal(err)
		}
		size += writeSized(f.t, p, mapGLBBytes(f.t, 1000), 0)
	}
	bvh, _ := f.root.BVHPath(key, meshjobs.QualityStandard)
	return size + writeSized(f.t, bvh, []byte("bvh"), 300)
}

// seedMatch registers match id on the map module `module` (asset "asset", version "v1") with its
// standard layer naming `textures`, the layer's copy in the shared cache and the textures in the
// depot. It returns the bytes of the match folder, of the layer files within it, of the cache
// copy, and the cache file's path.
func (f *hostFixture) seedMatch(id, module string, textures ...string) (folder, layer, cache int64, cachePath string) {
	f.t.Helper()
	meta := store.Match{MatchID: id, MapName: "M", MapModule: module, MapAssetID: "asset", Build: "b1", ImportedAt: "2026-01-01T00:00:00Z"}
	if err := f.root.SaveMatchMeta(id, meta); err != nil {
		f.t.Fatal(err)
	}
	stats := fmt.Sprintf(`{"MatchInfo":{"MapVariant":{"AssetId":%q,"VersionId":"v1"}}}`, "asset")
	folder += writeSized(f.t, variantPath(f.root, id, "stats-full.json"), []byte(stats), len(stats))
	folder += writeSized(f.t, variantPath(f.root, id, "map.mvar"), []byte("mvar-of-the-map"), 500)
	folder += writeSized(f.t, variantPath(f.root, id, "customization/1.json"), []byte("{}"), 200)
	layer = writeSized(f.t, variantPath(f.root, id, variantGLBName(meshjobs.QualityStandard)), layerGLBBytes(f.t, 1800, textures...), 0)
	layer += writeSized(f.t, variantPath(f.root, id, variantBVHName(meshjobs.QualityStandard)), []byte("bvh"), 100)
	info, err := os.Stat(variantPath(f.root, id, "match.json"))
	if err != nil {
		f.t.Fatal(err)
	}
	folder += info.Size() + layer
	for _, name := range textures {
		writeSized(f.t, filepath.Join(variantTexturesDir(f.root), name), []byte("ktx2"), 400)
	}
	key := matchVariantCacheKey(f.root, id, meta, meshjobs.QualityStandard)
	if key == "" {
		f.t.Fatal("no cache key for the fixture match")
	}
	cachePath = filepath.Join(f.root.Dir(), "variant-cache", key+".glb")
	cache = writeSized(f.t, cachePath, layerGLBBytes(f.t, 1800, textures...), 0)
	return folder, layer, cache, cachePath
}

func (f *hostFixture) texture(n int) string {
	return filepath.Join(variantTexturesDir(f.root), texName(n))
}

// TestHostUsage: the space is told apart: maps, layers (with their shared cache copy), the shared
// textures, the libraries and the rest; a map carries its matches.
func TestHostUsage(t *testing.T) {
	f := newHostFixture(t)
	mapBytes := f.seedMap("moda")
	folder1, layer1, _, _ := f.seedMatch("aa01", "moda", texName(1), texName(2))
	folder2, layer2, _, cachePath := f.seedMatch("aa02", "moda", texName(1)) // the same cache copy as aa01's
	cache := sizeOf(t, cachePath)
	f.seedMatch("bb01", "modb", texName(3)) // another map, so the first one's totals are its own
	lib := writeSized(t, filepath.Join(f.root.Dir(), "weapons", "index.json"), []byte("{}"), 700)
	lib += writeSized(t, filepath.Join(f.root.Dir(), "assets", "sounds", "a.ogg"), []byte("ogg"), 300)
	other := writeSized(t, filepath.Join(f.root.Dir(), "gamecms", "def.json"), []byte("{}"), 50)

	u, err := f.x.Usage()
	if err != nil {
		t.Fatal(err)
	}
	if u.Libraries != lib {
		t.Errorf("Libraries = %d, want %d", u.Libraries, lib)
	}
	if u.Textures != 3*400 {
		t.Errorf("Textures = %d, want 1200 (shared texture counted once)", u.Textures)
	}
	if u.Other != other {
		t.Errorf("Other = %d, want %d", u.Other, other)
	}
	if len(u.Maps) != 2 || u.Maps[0].MapKey != "moda" || u.Maps[1].MapKey != "modb" {
		t.Fatalf("Maps = %+v, want moda then modb", u.Maps)
	}
	m := u.Maps[0]
	if m.MapBytes != mapBytes {
		t.Errorf("MapBytes = %d, want %d", m.MapBytes, mapBytes)
	}
	if m.LayerBytes != layer1+layer2+cache {
		t.Errorf("LayerBytes = %d, want %d (two layers and the shared cache copy)", m.LayerBytes, layer1+layer2+cache)
	}
	if want := mapBytes + folder1 + folder2 + cache; m.Bytes != want {
		t.Errorf("Bytes = %d, want %d", m.Bytes, want)
	}
	if len(m.MatchIDs) != 2 || m.MatchIDs[0] != "aa01" || m.MatchIDs[1] != "aa02" {
		t.Errorf("MatchIDs = %v, want [aa01 aa02]", m.MatchIDs)
	}
}

// TestRemoveMatch: the match's files go, the map stays, a texture another layer names stays, the
// cache copy goes only with its last match, and the match reads absent.
func TestRemoveMatch(t *testing.T) {
	f := newHostFixture(t)
	f.withRunner()
	f.seedMap("moda")
	folder1, _, _, _ := f.seedMatch("aa01", "moda", texName(1), texName(2))
	folder2, _, _, cachePath := f.seedMatch("aa02", "moda", texName(1)) // the same cache copy as aa01's
	cache := sizeOf(t, cachePath)
	mapFile, _ := f.root.MeshPath("moda", meshjobs.QualityStandard)

	freed, err := f.x.RemoveMatch("aa01")
	if err != nil {
		t.Fatal(err)
	}
	if want := folder1 + 400; freed != want {
		t.Errorf("freed = %d, want %d (the folder and the texture only it named)", freed, want)
	}
	if exists(variantPath(f.root, "aa01", "match.json")) || exists(filepath.Dir(variantPath(f.root, "aa01", "match.json"))) {
		t.Error("the match folder is still there")
	}
	if !exists(f.texture(1)) {
		t.Error("a texture the other layer names was removed")
	}
	if exists(f.texture(2)) {
		t.Error("a texture no layer names any more was kept")
	}
	if !exists(cachePath) {
		t.Error("the cache copy the other match shares was removed")
	}
	if !exists(mapFile) {
		t.Error("the map was removed with one of its matches")
	}
	if st := f.x.Status("aa01", meshjobs.QualityStandard); st.State != StateAbsent {
		t.Errorf("Status after RemoveMatch = %+v, want absent", st)
	}
	if !exists(variantPath(f.root, "aa02", "match.json")) {
		t.Error("the other match was touched")
	}

	freed, err = f.x.RemoveMatch("aa02")
	if err != nil {
		t.Fatal(err)
	}
	if want := folder2 + 400 + cache; freed != want {
		t.Errorf("freed = %d, want %d (folder, last texture, cache copy)", freed, want)
	}
	if exists(f.texture(1)) || exists(cachePath) {
		t.Error("the last match left its texture or its cache copy behind")
	}
	if freed, err := f.x.RemoveMatch("aa02"); err != nil || freed != 0 {
		t.Errorf("removing a match twice = %d, %v, want 0 and no error", freed, err)
	}
}

// TestRemoveMatchRefusedWhileBuilding: a build of the match's layer or of its map blocks the
// removal and nothing is removed; builds of other things do not, and their queued builds of the
// removed match are taken out of the queue.
func TestRemoveMatchRefusedWhileBuilding(t *testing.T) {
	f := newHostFixture(t)
	f.seedMatch("aa01", "moda", texName(1))
	f.seedMatch("bb01", "modb", texName(2))

	for _, busy := range []string{variantJobKey("aa01", meshjobs.QualityStandard), "moda", meshjobs.JobKey("moda", meshjobs.QualityHigh), recodeJobKey("aa01")} {
		release := f.withRunner()
		f.forceBuild(busy)
		f.x.jobs.Enqueue(busy)
		waitJobBuilding(t, f.x.jobs, busy)
		if _, err := f.x.RemoveMatch("aa01"); !errors.Is(err, ErrBuilding) {
			t.Errorf("RemoveMatch during %s = %v, want ErrBuilding", busy, err)
		}
		if !exists(variantPath(f.root, "aa01", "match.json")) || !exists(f.texture(1)) {
			t.Errorf("a refused RemoveMatch during %s removed files", busy)
		}
		release()
	}

	release := f.withRunner()
	f.x.jobs.Enqueue("modb") // another map's build runs
	waitJobBuilding(t, f.x.jobs, "modb")
	f.x.jobs.Enqueue(variantJobKey("aa01", meshjobs.QualityHigh))
	if _, err := f.x.RemoveMatch("aa01"); err != nil {
		t.Fatalf("RemoveMatch during another map's build: %v", err)
	}
	if s := f.x.jobs.Snapshot(variantJobKey("aa01", meshjobs.QualityHigh)); s.State != meshjobs.StateAbsent {
		t.Errorf("queued layer build of the removed match = %s, want absent", s.State)
	}
	release()
}

// TestRemoveKeepsTexturesWhileALayerBuilds: a layer build of another match may be about to name
// any depot image, so textures stay while one runs; the next removal after it sweeps them.
func TestRemoveKeepsTexturesWhileALayerBuilds(t *testing.T) {
	f := newHostFixture(t)
	release := f.withRunner()
	f.seedMatch("aa01", "moda", texName(1))
	f.seedMatch("bb01", "modb", texName(2))
	other := variantJobKey("bb01", meshjobs.QualityHigh)
	f.x.jobs.Enqueue(other)
	waitJobBuilding(t, f.x.jobs, other)

	if _, err := f.x.RemoveMatch("aa01"); err != nil {
		t.Fatal(err)
	}
	if exists(variantPath(f.root, "aa01", "match.json")) {
		t.Error("the match was not removed")
	}
	if !exists(f.texture(1)) {
		t.Error("a texture was removed while a layer build was running")
	}
	release()
	for f.x.jobs.Snapshot(other).State == meshjobs.StateBuilding {
		time.Sleep(time.Millisecond)
	}
	if _, err := f.x.RemoveMatch("bb01"); err != nil {
		t.Fatal(err)
	}
	if exists(f.texture(1)) || exists(f.texture(2)) {
		t.Error("textures no layer names were not swept once no layer was building")
	}
}

// TestRemoveKeepsATextureItCannotVouchFor: a layer file that cannot be read may name any image,
// so no texture is removed.
func TestRemoveKeepsATextureItCannotVouchFor(t *testing.T) {
	f := newHostFixture(t)
	f.seedMatch("aa01", "moda", texName(1))
	f.seedMatch("bb01", "modb", texName(2))
	writeSized(t, variantPath(f.root, "bb01", variantGLBName(meshjobs.QualityHigh)), []byte("not a glb at all, but long enough to read"), 60)

	if _, err := f.x.RemoveMatch("aa01"); err != nil {
		t.Fatal(err)
	}
	if !exists(f.texture(1)) || !exists(f.texture(2)) {
		t.Error("a texture was removed although a layer could not be read")
	}
}

// TestRemoveMap: the map's files in every quality, its layers and their cache copies go; the
// registered data stays so the map can be built again; another map is untouched; the matches
// read absent.
func TestRemoveMap(t *testing.T) {
	f := newHostFixture(t)
	f.withRunner()
	mapBytes := f.seedMap("moda")
	f.seedMap("modb")
	_, layer1, _, _ := f.seedMatch("aa01", "moda", texName(1))
	_, layer2, _, cachePath := f.seedMatch("aa02", "moda", texName(2))
	cache := sizeOf(t, cachePath)
	_, _, _, otherCachePath := f.seedMatch("bb01", "modb", texName(3))
	// A high layer's preview, which a killed build can leave.
	prev := writeSized(t, variantPath(f.root, "aa01", variantPreviewName(meshjobs.QualityHigh)), layerGLBBytes(t, 200, texName(1)), 0)

	freed, err := f.x.RemoveMap("moda")
	if err != nil {
		t.Fatal(err)
	}
	if want := mapBytes + layer1 + layer2 + prev + cache + 2*400; freed != want {
		t.Errorf("freed = %d, want %d", freed, want)
	}
	for _, q := range []meshjobs.Quality{meshjobs.QualityStandard, meshjobs.QualityHigh} {
		p, _ := f.root.MeshPath("moda", q)
		if exists(p) {
			t.Errorf("map file %s kept", p)
		}
	}
	if exists(variantPath(f.root, "aa01", variantGLBName(meshjobs.QualityStandard))) || exists(cachePath) {
		t.Error("a layer or its cache copy was kept")
	}
	if !exists(variantPath(f.root, "aa01", "match.json")) || !exists(variantPath(f.root, "aa01", "map.mvar")) {
		t.Error("the registered data of the match was removed with the map")
	}
	if exists(f.texture(1)) || exists(f.texture(2)) {
		t.Error("textures only the removed layers named were kept")
	}
	if !exists(f.texture(3)) || !exists(otherCachePath) {
		t.Error("another map's layer files were touched")
	}
	if p, _ := f.root.MeshPath("modb", meshjobs.QualityHigh); !exists(p) {
		t.Error("another map's mesh was touched")
	}
	for _, id := range []string{"aa01", "aa02"} {
		if st := f.x.Status(id, meshjobs.QualityStandard); st.State != StateAbsent {
			t.Errorf("Status(%s) after RemoveMap = %+v, want absent", id, st)
		}
	}
	if st := f.x.Status("bb01", meshjobs.QualityStandard); st.State != StateReady {
		t.Errorf("Status of another map's match = %+v, want ready", st)
	}
	if freed, err := f.x.RemoveMap("moda"); err != nil || freed != 0 {
		t.Errorf("removing a map twice = %d, %v, want 0 and no error", freed, err)
	}
}

// TestRemoveMapRefusedWhileBuilding: a build of the map or of one of its matches' layers blocks
// the removal; a queued build of the map is taken out of the queue by a removal that goes ahead.
func TestRemoveMapRefusedWhileBuilding(t *testing.T) {
	f := newHostFixture(t)
	f.seedMap("moda")
	f.seedMatch("aa01", "moda", texName(1))
	mapFile, _ := f.root.MeshPath("moda", meshjobs.QualityStandard)

	for _, busy := range []string{"moda", meshjobs.JobKey("moda", meshjobs.QualityHigh), variantJobKey("aa01", meshjobs.QualityStandard)} {
		release := f.withRunner()
		f.forceBuild(busy)
		f.x.jobs.Enqueue(busy)
		waitJobBuilding(t, f.x.jobs, busy)
		if _, err := f.x.RemoveMap("moda"); !errors.Is(err, ErrBuilding) {
			t.Errorf("RemoveMap during %s = %v, want ErrBuilding", busy, err)
		}
		if !exists(mapFile) {
			t.Errorf("a refused RemoveMap during %s removed the map", busy)
		}
		release()
	}

	release := f.withRunner()
	f.x.jobs.Enqueue("other")
	waitJobBuilding(t, f.x.jobs, "other")
	f.x.jobs.Enqueue(meshjobs.JobKey("moda", meshjobs.QualityHigh))
	if _, err := f.x.RemoveMap("moda"); err != nil {
		t.Fatalf("RemoveMap during another map's build: %v", err)
	}
	if s := f.x.jobs.Snapshot(meshjobs.JobKey("moda", meshjobs.QualityHigh)); s.State != meshjobs.StateAbsent {
		t.Errorf("queued build of the removed map = %s, want absent", s.State)
	}
	release()
}

// TestRemoveStaysInsideTheDataFolder: an id or a key that is a path, or a link inside a match
// folder that leads outside the data folder, removes nothing outside it.
func TestRemoveStaysInsideTheDataFolder(t *testing.T) {
	f := newHostFixture(t)
	outside := t.TempDir()
	keep := filepath.Join(outside, "keep.txt")
	writeSized(t, keep, []byte("outside"), 10)
	f.seedMap("moda")
	f.seedMatch("aa01", "moda", texName(1))

	for _, id := range []string{"..", "../" + filepath.Base(outside), "", "a/b", `..\x`} {
		if _, err := f.x.RemoveMatch(id); err == nil {
			t.Errorf("RemoveMatch(%q) did not fail", id)
		}
	}
	for _, key := range []string{"", "a/b", `a\b`, "c:x", "../x"} {
		if _, err := f.x.RemoveMap(key); err == nil {
			t.Errorf("RemoveMap(%q) did not fail", key)
		}
	}
	link := filepath.Join(filepath.Dir(variantPath(f.root, "aa01", "match.json")), "camera-scripts")
	if !makeDirLink(t, link, outside) {
		t.Skip("cannot create a directory link on this machine")
	}
	if _, err := f.x.RemoveMatch("aa01"); err == nil {
		t.Error("RemoveMatch went through a directory link")
	}
	if !exists(keep) {
		t.Fatal("a file outside the data folder was removed through a link")
	}
	if !exists(variantPath(f.root, "aa01", "map.mvar")) {
		t.Error("a refused RemoveMatch removed files")
	}
}

// makeDirLink makes a directory link (a symlink, else a junction on Windows) at link to target.
func makeDirLink(t *testing.T, link, target string) bool {
	t.Helper()
	if err := os.Symlink(target, link); err == nil {
		return true
	}
	if runtime.GOOS != "windows" {
		return false
	}
	return exec.Command("cmd", "/c", "mklink", "/J", link, target).Run() == nil
}

// TestHostCancel: the match's queued builds leave the queue and the running one is cancelled,
// at the quality asked and no other; the match then reads absent.
func TestHostCancel(t *testing.T) {
	f := newHostFixture(t)
	f.withRunner()
	f.seedMatch("aa01", "moda", texName(1))
	f.seedMatch("bb01", "modb", texName(2))

	f.x.Prepare("bb01", meshjobs.QualityStandard) // the map of bb01 builds, its layer queues
	waitJobBuilding(t, f.x.jobs, "modb")
	f.x.Prepare("aa01", meshjobs.QualityStandard)
	f.x.Prepare("aa01", meshjobs.QualityHigh)
	if st := f.x.Status("aa01", meshjobs.QualityStandard); st.State != StateQueued {
		t.Fatalf("before Cancel: %+v, want queued", st)
	}

	if st := f.x.Cancel("aa01", meshjobs.QualityStandard); st.State != StateAbsent {
		t.Errorf("Cancel = %+v, want absent", st)
	}
	if s := f.x.Status("aa01", meshjobs.QualityHigh); s.State != StateQueued {
		t.Errorf("the other quality = %+v, want still queued", s)
	}

	f.x.Cancel("bb01", meshjobs.QualityStandard)
	waitJobState(t, f.x.jobs, "modb", meshjobs.StateCancelled)
	if st := f.x.Status("bb01", meshjobs.QualityStandard); st.State != StateAbsent {
		t.Errorf("a cancelled running build = %+v, want absent", st)
	}
	if st := f.x.Cancel("nomatch", meshjobs.QualityStandard); st.State != StateAbsent {
		t.Errorf("Cancel of an unregistered match = %+v, want absent", st)
	}
}

// TestLibrariesStatus: the libraries' first build as one state: unavailable without a game, absent
// before it starts, building while one library builds or the coatings setup runs, failed with the
// failing library's error, ready when each is.
func TestLibrariesStatus(t *testing.T) {
	ready, building, failed, absent := snap("ready", 1, ""), snap("building", 0.5, ""), snap("failed", 0, "boom"), snap("absent", 0, "")
	cases := []struct {
		name  string
		snaps []meshjobs.Snapshot
		setup bool
		want  HostStatus
	}{
		{"nothing started", []meshjobs.Snapshot{absent, absent}, false, HostStatus{State: StateAbsent}},
		{"one building", []meshjobs.Snapshot{ready, building}, false, HostStatus{State: StateBuilding, Progress: 0.75}},
		{"setup running before any library queues", []meshjobs.Snapshot{absent, ready}, true, HostStatus{State: StateBuilding, Progress: 0.5}},
		{"failed", []meshjobs.Snapshot{ready, failed}, false, HostStatus{State: StateFailed, Progress: 0.5, Error: "boom"}},
		{"all ready", []meshjobs.Snapshot{ready, ready}, false, HostStatus{State: StateReady, Progress: 1}},
	}
	for _, c := range cases {
		if got := librariesStatus(c.snaps, false, c.setup); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
	if got := librariesStatus([]meshjobs.Snapshot{absent}, true, false); got.State != StateUnavailable {
		t.Errorf("without a game: %+v, want unavailable", got)
	}

	f := newHostFixture(t)
	f.withRunner()
	if st := f.x.LibrariesStatus(); st.State != StateAbsent {
		t.Errorf("a runner that built nothing: %+v, want absent", st)
	}
	f.x.jobs.Enqueue(meshjobs.JobWeapons)
	if st := f.x.LibrariesStatus(); st.State != StateBuilding && st.State != StateQueued {
		t.Errorf("one library queued: %+v, want building or queued", st)
	}
	if st := (&Host{h: newTestHandlers(f.root, nil)}).LibrariesStatus(); st.State != StateUnavailable {
		t.Errorf("a host without a game: %+v, want unavailable", st)
	}
}

// waitJobState waits for the runner to read module in state want.
func waitJobState(t *testing.T, r *meshjobs.Runner, module string, want meshjobs.State) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for r.Snapshot(module).State != want {
		if time.Now().After(deadline) {
			t.Fatalf("%s never reached %s (last %s)", module, want, r.Snapshot(module).State)
		}
		time.Sleep(time.Millisecond)
	}
}

// waitJobBuilding waits for module's build to run.
func waitJobBuilding(t *testing.T, r *meshjobs.Runner, module string) {
	t.Helper()
	waitJobState(t, r, module, meshjobs.StateBuilding)
}
