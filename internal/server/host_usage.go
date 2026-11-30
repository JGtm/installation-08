// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// host_usage.go — how much room the host's data folder takes, told apart by what holds it: the
// built maps, the variant layers (with their copies in the shared cache), the textures the layers
// share, the one-time libraries, and the rest. Reads only; nothing here changes a file.

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// HostUsage is the room the host's data folder takes, in bytes.
type HostUsage struct {
	// Libraries is the one-time libraries (weapons, first-person view, armor pieces, icons,
	// sounds, backdrop, coatings export), which the host never removes.
	Libraries int64
	// Maps has one entry per map that has a built file or a registered match, by map key.
	Maps []HostMapUsage
	// Textures is the depot of images the variant layers share, each stored once.
	Textures int64
	// Other is everything else under the folder: shared definitions the registrations fetched,
	// files no registered match or built map owns, temporary files.
	Other int64
}

// HostMapUsage is one map's share.
type HostMapUsage struct {
	// MapKey is the map's key in the scene's folder (meshKeyOf of its matches).
	MapKey string
	// Bytes is MapBytes plus everything the registered matches of the map and their layers'
	// shared copies take, the layers' own files included.
	Bytes int64
	// MapBytes is the map's own files: its mesh and ray index, every quality.
	MapBytes int64
	// LayerBytes is the variant layers of the map's matches (every quality, previews and ray
	// indexes included) and their copies in the shared cache.
	LayerBytes int64
	// MatchIDs are the registered matches of the map, sorted.
	MatchIDs []string
}

// libraryFolders are the folders of the data folder the one-time libraries fill. A library moved
// aside for its rebuild keeps its name with staleSuffix.
var libraryFolders = map[string]bool{
	"weapons": true, "first-person": true, "spartan-pieces": true, "assets": true, "ekur": true, "tools": true,
}

// layerFileNames are the names, in a match folder, of the files a variant layer's builds write.
func layerFileNames() []string {
	var names []string
	for _, q := range []meshjobs.Quality{meshjobs.QualityStandard, meshjobs.QualityHigh} {
		names = append(names, variantGLBName(q), variantPreviewName(q), variantBVHName(q))
	}
	return names
}

// mapFileKey is the map key a file of maps/ belongs to: its name without the quality and the
// extension. ok is false for a name that is not a map's mesh or ray index.
func mapFileKey(name string) (key string, ok bool) {
	for _, suffix := range []string{".high.glb", ".high.bvh", ".glb", ".bvh"} {
		if key, found := strings.CutSuffix(name, suffix); found {
			return key, store.ModuleKeyValid(key)
		}
	}
	return "", false
}

// registeredMatches is the matches the host knows (those with a summary), by id.
func (x *Host) registeredMatches() (map[string]store.Match, error) {
	ms, err := x.h.root.ListMatches()
	if err != nil {
		return nil, err
	}
	out := make(map[string]store.Match, len(ms))
	for _, m := range ms {
		out[m.MatchID] = m
	}
	return out, nil
}

// cacheKeysOf is the names of the shared cache files a match's layers have, one per quality
// whose key can be computed.
func (x *Host) cacheKeysOf(id string, meta store.Match) []string {
	var keys []string
	for _, q := range []meshjobs.Quality{meshjobs.QualityStandard, meshjobs.QualityHigh} {
		if key := matchVariantCacheKey(x.h.root, id, meta, q); key != "" {
			keys = append(keys, key+".glb")
		}
	}
	return keys
}

// Usage measures the data folder. A file is counted once, under the first of: a built map, a
// registered match (its whole folder, the layer's files apart), a shared cache copy of a
// registered match's layer, the texture depot, a library folder; the rest is Other.
func (x *Host) Usage() (HostUsage, error) {
	root := x.h.root
	matches, err := x.registeredMatches()
	if err != nil {
		return HostUsage{}, err
	}
	var u HostUsage
	byKey := map[string]*HostMapUsage{}
	mapOf := func(key string) *HostMapUsage {
		if byKey[key] == nil {
			byKey[key] = &HostMapUsage{MapKey: key}
		}
		return byKey[key]
	}
	cacheOwner := map[string]string{}
	for id, meta := range matches {
		if key := meshKeyOf(meta); key != "" {
			m := mapOf(key)
			m.MatchIDs = append(m.MatchIDs, id)
		}
	}
	entries, err := os.ReadDir(root.Dir())
	if err != nil {
		return HostUsage{}, err
	}
	for _, e := range entries {
		path := filepath.Join(root.Dir(), e.Name())
		switch name := e.Name(); {
		case !e.IsDir():
			u.Other += sizeOfEntry(e)
		case name == "maps":
			err = forEachFile(path, func(file string, size int64) {
				if key, ok := mapFileKey(filepath.Base(file)); ok {
					m := mapOf(key)
					m.MapBytes += size
					m.Bytes += size
					return
				}
				u.Other += size
			})
		case name == "matches":
			err = x.usageOfMatches(path, matches, &u, mapOf)
		case name == "variant-cache":
			for id, meta := range matches {
				for _, file := range x.cacheKeysOf(id, meta) {
					cacheOwner[file] = meshKeyOf(meta)
				}
			}
			err = forEachFile(path, func(file string, size int64) {
				if key, ok := cacheOwner[filepath.Base(file)]; ok && key != "" {
					m := mapOf(key)
					m.LayerBytes += size
					m.Bytes += size
					return
				}
				u.Other += size
			})
		case name == "variant-textures":
			err = forEachFile(path, func(_ string, size int64) { u.Textures += size })
		case libraryFolders[strings.TrimSuffix(name, staleSuffix)]:
			err = forEachFile(path, func(_ string, size int64) { u.Libraries += size })
		default:
			err = forEachFile(path, func(_ string, size int64) { u.Other += size })
		}
		if err != nil {
			return HostUsage{}, err
		}
	}
	for _, m := range byKey {
		sort.Strings(m.MatchIDs)
		u.Maps = append(u.Maps, *m)
	}
	sort.Slice(u.Maps, func(i, j int) bool { return u.Maps[i].MapKey < u.Maps[j].MapKey })
	return u, nil
}

// usageOfMatches adds each match folder of dir: to its map when the match is registered, to Other
// when not.
func (x *Host) usageOfMatches(dir string, matches map[string]store.Match, u *HostUsage, mapOf func(string) *HostMapUsage) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	layerNames := map[string]bool{}
	for _, n := range layerFileNames() {
		layerNames[n] = true
	}
	for _, e := range entries {
		if !e.IsDir() {
			u.Other += sizeOfEntry(e)
			continue
		}
		var total, layers int64
		err := forEachFile(filepath.Join(dir, e.Name()), func(file string, size int64) {
			total += size
			if filepath.Dir(file) == filepath.Join(dir, e.Name()) && layerNames[filepath.Base(file)] {
				layers += size
			}
		})
		if err != nil {
			return err
		}
		meta, registered := matches[e.Name()]
		key := ""
		if registered {
			key = meshKeyOf(meta)
		}
		if key == "" {
			u.Other += total
			continue
		}
		m := mapOf(key)
		m.Bytes += total
		m.LayerBytes += layers
	}
	return nil
}

// sizeOfEntry is the size of a directory entry that is a regular file, 0 for any other kind
// (a link is never followed).
func sizeOfEntry(e fs.DirEntry) int64 {
	if !e.Type().IsRegular() {
		return 0
	}
	info, err := e.Info()
	if err != nil {
		return 0
	}
	return info.Size()
}

// forEachFile calls fn with each regular file under dir and its size. A link is neither followed
// nor counted; a file that goes away during the walk (a build renaming a temporary file) is
// skipped; any other error stops the walk.
func forEachFile(dir string, fn func(path string, size int64)) error {
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				fn(path, info.Size())
			}
		}
		return nil
	})
	return err
}
