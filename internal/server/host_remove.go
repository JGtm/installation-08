// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// host_remove.go — what the host removes from its data folder to make room, and the cancelling of
// a match's builds. A removal runs while no build can start (meshjobs.Runner.Exclusive), refuses
// when the running build reads the files, takes the queued builds of what it removes out of the
// queue, deletes only plain files and folders under the data folder (a link anywhere on the way
// refuses the removal), and leaves the registered data a rebuild needs unless it is the match
// itself that is removed.
//
// A texture of the shared depot is named by the layers' GLB headers (texcompress.ExternalImages
// over matches/<id>/*.glb and variant-cache/*.glb): that is the one and only way the code finds a
// layer using a texture. A removal deletes a texture only when no GLB left on disk names it, and
// only when no layer is being built: a build skips writing a texture the depot already has, so a
// running one may be about to name any of them. Textures a removal could not delete for that
// reason go with the next removal made while no layer builds.

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/safefs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
)

// ErrBuilding is a removal's refusal: the build that is running reads the files to remove. The build may
// run in another process: with a build gate (HostOptions.Gate) a removal refuses as soon as the gate
// holds one of the keys it needs, and never waits.
var ErrBuilding = errors.New("theater: a build that reads these files is running")

// qualities are the two texture qualities a build can be asked in.
var qualities = []meshjobs.Quality{meshjobs.QualityStandard, meshjobs.QualityHigh}

// variantJobKeys are the runner keys of a match's variant layer, every quality.
func variantJobKeys(id string) []string {
	var keys []string
	for _, q := range qualities {
		keys = append(keys, variantJobKey(id, q))
	}
	return keys
}

// mapJobKeys are the runner keys of a map's mesh, every quality.
func mapJobKeys(key string) []string {
	if key == "" {
		return nil
	}
	var keys []string
	for _, q := range qualities {
		keys = append(keys, meshjobs.JobKey(key, q))
	}
	return keys
}

// exclusive runs fn with no build able to start, after taking the queued builds drop selects out
// of the queue; it returns ErrBuilding without doing anything when the running build is one busy
// selects. Without a runner there is nothing to wait for. fn learns whether a variant layer is
// being built.
//
// With a build gate (HostOptions.Gate) every key busy selects is first tried, never waited for: one
// held by any process (this one included) is a build that reads the files to remove, so the answer is
// ErrBuilding and nothing is done. The keys are held until fn returns, so no process starts one of
// those builds meanwhile. The depot of shared textures is tried too: when it is held (a layer is
// being built, in this process or another) fn learns that a layer is being built, so no image is
// deleted.
func (x *Host) exclusive(drop, busy map[string]bool, fn func(layerBuilding bool)) error {
	if g := x.h.gate; g != nil {
		release, ok := meshjobs.TryAcquireAll(g, sortedKeys(busy))
		if !ok {
			return ErrBuilding
		}
		defer release()
		releaseDepot, free := g.TryAcquire(gateKeyTextures)
		if free && releaseDepot != nil {
			defer releaseDepot()
		}
		inner := fn
		fn = func(layerBuilding bool) { inner(layerBuilding || !free) }
	}
	if x.jobs == nil {
		fn(false)
		return nil
	}
	ran := x.jobs.Exclusive(
		func(queued string) bool { return drop[queued] },
		func(active string) bool { return busy[active] },
		func(active string) {
			module, _ := meshjobs.SplitQuality(active)
			_, isLayer := variantJobID(module)
			fn(isLayer)
		})
	if !ran {
		return ErrBuilding
	}
	return nil
}

// keySet makes a set of keys.
func keySet(lists ...[]string) map[string]bool {
	set := map[string]bool{}
	for _, l := range lists {
		for _, k := range l {
			set[k] = true
		}
	}
	return set
}

// RemoveMatch removes a match: its folder (the registered data and the layers built from it),
// the shared cache copies of its layers that no other match of the map has, and the textures no
// layer names any more. The map stays. A match that is not there frees 0 and is no error.
// ErrBuilding when a build of the match's layer or of its map, or the re-decode of its replay, is
// running (the map build of a Forge map reads the registered data of one of its matches).
func (x *Host) RemoveMatch(id string) (int64, error) {
	if !store.MatchIDValid(id) {
		return 0, fmt.Errorf("remove match: invalid match id %q", id)
	}
	x.refused.Delete(id)
	root := x.h.root
	meta, err := root.MatchMeta(id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		slog.Warn("remove match: summary unreadable, removing the folder anyway", "id", id, "err", err)
	}
	mapKey := ""
	if err == nil {
		mapKey = meshKeyOf(meta)
	}
	siblings, err := x.siblingsOf(id, mapKey)
	if err != nil {
		return 0, err
	}
	layers, maps := variantJobKeys(id), mapJobKeys(mapKey)
	// The re-decode of the match's replay writes into the match folder this removal deletes.
	recode := []string{recodeJobKey(id)}
	drop := keySet(layers, recode)
	if len(siblings) == 0 {
		// Nothing else of this map is registered: no one wants its queued build.
		drop = keySet(layers, maps, recode)
	}
	var freed int64
	var removeErr error
	if err := x.exclusive(drop, keySet(layers, maps, recode), func(layerBuilding bool) {
		freed, removeErr = x.removeMatchFiles(id, meta, siblings, layerBuilding)
	}); err != nil {
		return 0, err
	}
	return freed, removeErr
}

// siblingsOf is the registered matches other than id that are on map key (none when key is "").
func (x *Host) siblingsOf(id, key string) (map[string]store.Match, error) {
	out := map[string]store.Match{}
	if key == "" {
		return out, nil
	}
	all, err := x.registeredMatches()
	if err != nil {
		return nil, err
	}
	for other, meta := range all {
		if other != id && meshKeyOf(meta) == key {
			out[other] = meta
		}
	}
	return out, nil
}

func (x *Host) removeMatchFiles(id string, meta store.Match, siblings map[string]store.Match, layerBuilding bool) (int64, error) {
	root := x.h.root
	dir := filepath.Dir(variantPath(root, id, "match.json"))
	c := confined{dir: root.Dir()}
	if _, err := os.Lstat(dir); errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err := c.checkTree(dir, "match folder"); err != nil {
		return 0, err
	}
	// The copies of this match's layers in the shared cache that no sibling shares.
	shared := map[string]bool{}
	for sid, smeta := range siblings {
		for _, file := range x.cacheKeysOf(sid, smeta) {
			shared[file] = true
		}
	}
	var caches []string
	if meta.MapModule != "" {
		for _, file := range x.cacheKeysOf(id, meta) {
			if !shared[file] {
				caches = append(caches, filepath.Join(root.Dir(), "variant-cache", file))
			}
		}
	}
	size := treeSize(dir)
	// The summary goes first: whatever else fails, the match no longer reads registered.
	if _, err := c.file(variantPath(root, id, "match.json")); err != nil {
		return 0, err
	}
	if err := safefs.RemoveTree(dir, "match folder"); err != nil {
		return 0, err
	}
	freed := size
	var errs []error
	for _, p := range caches {
		n, err := c.file(p)
		freed += n
		errs = append(errs, err)
	}
	n, err := x.sweepTextures(layerBuilding)
	return freed + n, errors.Join(append(errs, err)...)
}

// RemoveMap removes a map's built files, every quality, and the layers built for its registered
// matches with their shared cache copies, then the textures no layer names any more. The matches
// stay registered, so the map builds again when asked. A map that is not there frees 0 and is no
// error. ErrBuilding when a build of the map or of one of its matches' layers is running.
func (x *Host) RemoveMap(key string) (int64, error) {
	if !store.ModuleKeyValid(key) {
		return 0, fmt.Errorf("remove map: invalid map key %q", key)
	}
	all, err := x.registeredMatches()
	if err != nil {
		return 0, err
	}
	var ids []string
	jobs := mapJobKeys(key)
	for id, meta := range all {
		if meshKeyOf(meta) == key {
			ids = append(ids, id)
			jobs = append(jobs, variantJobKeys(id)...)
		}
	}
	var freed int64
	var removeErr error
	set := keySet(jobs)
	if err := x.exclusive(set, set, func(layerBuilding bool) {
		freed, removeErr = x.removeMapFiles(key, ids, all, layerBuilding)
	}); err != nil {
		return 0, err
	}
	return freed, removeErr
}

func (x *Host) removeMapFiles(key string, ids []string, all map[string]store.Match, layerBuilding bool) (int64, error) {
	root := x.h.root
	c := confined{dir: root.Dir()}
	var paths []string
	for _, q := range qualities {
		mesh, err := root.MeshPath(key, q)
		if err != nil {
			return 0, err
		}
		bvh, err := root.BVHPath(key, q)
		if err != nil {
			return 0, err
		}
		paths = append(paths, mesh, bvh)
	}
	for _, id := range ids {
		for _, name := range layerFileNames() {
			paths = append(paths, variantPath(root, id, name))
		}
		for _, file := range x.cacheKeysOf(id, all[id]) {
			paths = append(paths, filepath.Join(root.Dir(), "variant-cache", file))
		}
	}
	var freed int64
	var errs []error
	done := map[string]bool{}
	for _, p := range paths {
		if done[p] {
			continue // a cache copy the map's matches share
		}
		done[p] = true
		n, err := c.file(p)
		freed += n
		errs = append(errs, err)
	}
	n, err := x.sweepTextures(layerBuilding)
	return freed + n, errors.Join(append(errs, err)...)
}

// sweepTextures deletes the depot images no layer on disk names, and returns the bytes freed.
// Nothing is deleted while a layer is being built, or when a layer's header cannot be read (it
// may name any image): the images stay and the next sweep takes them.
func (x *Host) sweepTextures(layerBuilding bool) (int64, error) {
	root := x.h.root
	depot := variantTexturesDir(root)
	entries, err := os.ReadDir(depot)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if layerBuilding {
		return 0, nil
	}
	named, complete := namedTextures(root)
	if !complete {
		slog.Warn("texture sweep skipped: a layer file could not be read")
		return 0, nil
	}
	c := confined{dir: root.Dir()}
	var freed int64
	var errs []error
	for _, e := range entries {
		if !texcompress.IsDepotName(e.Name()) || named[e.Name()] {
			continue
		}
		n, err := c.file(filepath.Join(depot, e.Name()))
		freed += n
		errs = append(errs, err)
	}
	return freed, errors.Join(errs...)
}

// namedTextures is the set of depot images the layer files on disk name: the GLBs of each match
// folder and of the shared cache. complete is false when one of them cannot be read.
func namedTextures(root *store.Root) (names map[string]bool, complete bool) {
	var files []string
	matches, err := os.ReadDir(root.MatchesDir())
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, false
	}
	for _, m := range matches {
		if !m.IsDir() {
			continue
		}
		files = append(files, globGLB(filepath.Join(root.MatchesDir(), m.Name()))...)
	}
	files = append(files, globGLB(filepath.Join(root.Dir(), "variant-cache"))...)
	names = map[string]bool{}
	for _, f := range files {
		images, err := texcompress.ExternalImages(f)
		if errors.Is(err, os.ErrNotExist) {
			continue // gone since the listing
		}
		if err != nil {
			return nil, false
		}
		for _, name := range images {
			names[name] = true
		}
	}
	return names, true
}

// globGLB lists the .glb files directly in dir.
func globGLB(dir string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".glb") {
			out = append(out, filepath.Join(dir, e.Name()))
		}
	}
	return out
}

// treeSize is the bytes of the regular files under dir.
func treeSize(dir string) int64 {
	var total int64
	_ = forEachFile(dir, func(_ string, size int64) { total += size })
	return total
}

// confined deletes plain files under dir and nothing else.
type confined struct{ dir string }

// chain checks that every folder from dir down to path's parent is a plain folder (no symlink,
// no junction), so that path is under dir and not somewhere a link leads.
func (c confined) chain(path string) error {
	rel, err := filepath.Rel(c.dir, filepath.Dir(path))
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return fmt.Errorf("refusing to remove %s: outside the data folder", filepath.Base(path))
	}
	cur := c.dir
	if rel == "." {
		return nil
	}
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if err != nil {
			return err
		}
		if info.Mode()&(fs.ModeSymlink|fs.ModeIrregular) != 0 || !info.IsDir() {
			return fmt.Errorf("refusing to remove under %s: it is a link", part)
		}
	}
	return nil
}

// file deletes the plain file at path and returns its size. A file that is not there frees 0 and
// is no error; a link or a folder is refused.
func (c confined) file(path string) (int64, error) {
	if err := c.chain(path); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, err
	}
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if !info.Mode().IsRegular() {
		return 0, fmt.Errorf("refusing to remove %s: not a plain file", filepath.Base(path))
	}
	if err := os.Remove(path); err != nil {
		return 0, err
	}
	return info.Size(), nil
}

// checkTree refuses a folder that is, or holds, a link, or whose way from the data folder has one.
func (c confined) checkTree(dir, what string) error {
	if err := c.chain(dir); err != nil {
		return err
	}
	return safefs.CheckTree(dir, what)
}
