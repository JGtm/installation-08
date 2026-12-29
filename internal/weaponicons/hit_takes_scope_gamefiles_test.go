// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package weaponicons

import (
	"encoding/binary"
	"io/fs"
	"path/filepath"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// weapHitTakesScope is bit 5 of the weapon's second switch word (weap root +0x8a8): a hit throws the holder
// out of the scope.
const (
	weapHitTakesScopeWord = 0x8a8
	weapHitTakesScope     = 1 << 5
	weapHitTakesScopeRoot = 4504 // the root's size the offset was read against
)

// TestHitTakesScopeMatchesTheGame holds the decoder's table (replay/zoom_descope.go) to the switch of every
// installed weapon.
func TestHitTakesScopeMatchesTheGame(t *testing.T) {
	root, err := himap.DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	// Every module of tag data: some weapons live in one map's own module.
	var paths []string
	err = filepath.WalkDir(filepath.Join(root, "any"), func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && filepath.Ext(p) == ".module" {
			paths = append(paths, p)
		}
		return err
	})
	if err != nil || len(paths) == 0 {
		t.Skipf("no installed module: %v", err)
	}
	ix, err := himap.NewModuleIndex(paths...)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ix.Close() }()
	read, with := 0, 0
	for _, id := range ix.EntreesDuGroupe("weap") {
		tag, err := ix.Extract(id)
		if err != nil {
			t.Errorf("weap %08x: %v", id, err)
			continue
		}
		w, err := openWeapTag(tag)
		if err != nil {
			t.Errorf("weap %08x: %v", id, err)
			continue
		}
		main, err := w.rootBlock()
		if err != nil {
			t.Errorf("weap %08x: %v", id, err)
			continue
		}
		at, size := w.blockAbs(main)
		if at < 0 || size != weapHitTakesScopeRoot || at+size > len(tag) {
			t.Errorf("weap %08x: root of %d bytes, want %d", id, size, weapHitTakesScopeRoot)
			continue
		}
		read++
		got := binary.LittleEndian.Uint32(tag[at+weapHitTakesScopeWord:])&weapHitTakesScope != 0
		if got {
			with++
		}
		if got != replay.HitTakesScope(id) {
			t.Errorf("weap %08x: the game says %v, the table %v", id, got, !got)
		}
	}
	if read == 0 || with == 0 {
		t.Fatalf("%d weapons read, %d with the switch", read, with)
	}
	t.Logf("%d weapons read, %d with the switch", read, with)
}
