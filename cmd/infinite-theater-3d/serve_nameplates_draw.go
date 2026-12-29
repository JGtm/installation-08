// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// serve_nameplates_draw.go — the game-file drawer behind the nameplate routes, for the emblems
// Halo has no pre-rendered image of. Indexing the game's modules takes a moment, so it is made on
// the first nameplate that needs it, never at startup.

package main

import (
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/emblems"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

// lazyEmblemDrawer is a nameplateDrawer that opens the game files on first use.
type lazyEmblemDrawer struct {
	game string // the game's deploy root; empty finds the install
	once sync.Once
	d    *emblems.Drawer
}

func (l *lazyEmblemDrawer) drawer() *emblems.Drawer {
	l.once.Do(func() { l.d = emblems.NewDrawer(weaponicons.NewTagReaderAt(l.game)) })
	return l.d
}

func (l *lazyEmblemDrawer) NameplateInfo(theme, palette uint32) (string, bool) {
	return l.drawer().NameplateInfo(theme, palette)
}

func (l *lazyEmblemDrawer) Nameplate(theme, palette uint32, height int) ([]byte, string, error) {
	return l.drawer().Nameplate(theme, palette, height)
}

func (l *lazyEmblemDrawer) Emblem(theme, palette uint32, size int) ([]byte, error) {
	return l.drawer().Emblem(theme, palette, size)
}
