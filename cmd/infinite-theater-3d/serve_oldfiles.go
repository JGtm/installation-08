// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// serve_oldfiles.go — what an update could not build again is opened as the last version left it.
// A new version builds its own maps, layers, libraries and match documents. Where that fails (Halo
// is no longer on the PC, the disk is full, the film's pieces are gone) the old file is still there,
// and it is served: maps and layers here, the weapon, arm and armor libraries by librev.ServedDir,
// the sounds by soundsServedDir, match documents by store.MatchDocPath.

import (
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// openableBuild is the state a match is opened by: a map or a layer whose rebuild failed is ready
// while the file of an older build format is there. The runner keeps the failure (the menus show
// it, the log has its reason), and the next start of the app builds again.
func openableBuild(root *store.Root, s meshjobs.Snapshot) meshjobs.Snapshot {
	if s.State != meshjobs.StateFailed || !jobModuleOutdated(root, s.ModuleKey) {
		return s
	}
	return meshjobs.Snapshot{State: meshjobs.StateReady, ModuleKey: s.ModuleKey}
}

// openableMap is openableBuild for a match's world mesh, whose older file can have another name (servedMeshKey).
func openableMap(root *store.Root, meta store.Match, q meshjobs.Quality, s meshjobs.Snapshot) meshjobs.Snapshot {
	if s.State == meshjobs.StateFailed && servedMeshKey(root, meta, q) != meshKeyOf(meta) {
		return meshjobs.Snapshot{State: meshjobs.StateReady, ModuleKey: s.ModuleKey}
	}
	return openableBuild(root, s)
}
