// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package footstepsounds

import (
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
)

// fireTableTag builds a fake weapon tag whose fire sounds table (shots.go's fireTableOff,
// fireModeSize, fireModeShots) lists the given sound ids for each fire mode, in table order.
// Block 0 is the root (pointed at by the one Struct with FieldBlock -1), block 1 is the fire
// table, blocks 2.. are each mode's shots sub-block.
func fireTableTag(modes [][]uint32) *announcer.Tag {
	t := &announcer.Tag{}
	for _, m := range modes {
		for _, snd := range m {
			t.Deps = append(t.Deps, announcer.TagDep{Group: "snd!", GlobalID: snd})
		}
	}
	// root (block 0) found by the Struct with FieldBlock == -1
	t.Structs = append(t.Structs, announcer.TagStruct{FieldBlock: -1, Target: 0})
	// root +fireTableOff -> the fire table block (block 1)
	t.Structs = append(t.Structs, announcer.TagStruct{FieldBlock: 0, FieldOffset: fireTableOff, Target: 1})
	depIdx := 0
	for mi, m := range modes {
		sub := 2 + mi
		// mode element's +fireModeShots -> this mode's shots sub-block
		t.Structs = append(t.Structs, announcer.TagStruct{
			FieldBlock: 1, FieldOffset: mi*fireModeSize + fireModeShots, Target: sub,
		})
		for i := range m {
			t.Refs = append(t.Refs, announcer.TagRef{FieldBlock: sub, FieldOffset: i * 0x1c, Dep: depIdx})
			depIdx++
		}
	}
	return t
}

func TestModeShots(t *testing.T) {
	a, b, c, d := uint32(0xaaaaaaaa), uint32(0xbbbbbbbb), uint32(0xcccccccc), uint32(0xdddddddd)

	// A weapon with one shot sound in mode 0 and nothing in mode 1 (most weapons: Bandit-shaped).
	tag := fireTableTag([][]uint32{{a}})
	if got := modeShots(tag, 0); len(got) != 1 || got[0] != a {
		t.Fatalf("mode 0 of a single-shot weapon = %v, want [%08x]", got, a)
	}
	if got := modeShots(tag, 1); got != nil {
		t.Fatalf("mode 1 of a weapon with no second mode = %v, want nil", got)
	}

	// A table with two modes, mode 0 ambiguous (several candidates, Plasma-Pistol-shaped), mode 1
	// with its own single charged shot.
	tag = fireTableTag([][]uint32{{a, b, c}, {d}})
	if got := modeShots(tag, 0); len(got) != 3 || got[0] != a || got[1] != b || got[2] != c {
		t.Fatalf("mode 0 of a 3-candidate table = %v, want [%08x %08x %08x]", got, a, b, c)
	}
	if got := modeShots(tag, 1); len(got) != 1 || got[0] != d {
		t.Fatalf("mode 1 of a charged-fire table = %v, want [%08x]", got, d)
	}
}

func TestModeShot(t *testing.T) {
	a, b, c, d := uint32(0xaaaaaaaa), uint32(0xbbbbbbbb), uint32(0xcccccccc), uint32(0xdddddddd)
	weapon := uint32(1)
	bld := &builder{parsed: map[uint32]*announcer.Tag{weapon: fireTableTag([][]uint32{{a, b, c}, {d}})}}

	// Unchanged case: exactly one shot found overall never reaches modeShot (shots() short-circuits
	// at len(found)==1), but modeShot itself must still resolve a single-candidate mode cleanly.
	found := map[uint32]bool{a: true, b: true, c: true, d: true}
	if got := bld.modeShot([]uint32{weapon}, found, 0); got != a {
		t.Fatalf("modeShot mode 0 among 3 candidates = %08x, want first in table order %08x", got, a)
	}
	if got := bld.modeShot([]uint32{weapon}, found, 1); got != d {
		t.Fatalf("modeShot mode 1 (charged) = %08x, want %08x", got, d)
	}

	// A mode whose candidate never passed isShot (absent from found): modeShot must not invent one.
	found2 := map[uint32]bool{a: true, b: true, c: true}
	if got := bld.modeShot([]uint32{weapon}, found2, 1); got != 0 {
		t.Fatalf("modeShot mode 1 with no found candidate = %08x, want 0", got)
	}
}
