// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"slices"
	"testing"
)

func TestObjectiveNavColorName(t *testing.T) {
	for id, want := range map[uint32]string{0x5512b7ab: "white", 0x11db60a7: "black", 0x9955db6a: "enemy", 0x4ab5a4eb: "friendly", 0x158f9b5e: "158f9b5e"} {
		if got := navColorName(id); got != want {
			t.Errorf("navColorName(%08x) = %q, want %q", id, got, want)
		}
	}
}

func TestObjectiveFileStemsServed(t *testing.T) {
	stems := objectiveFileStems()
	if len(stems) != 26 {
		t.Fatalf("%d stems, want 26 (fill and outline per ownership for the waypoint and the carrier, two glyphs each, seven zone glyphs, two zone meters, the arrow): %v", len(stems), stems)
	}
	all := HudFileNames()
	for _, s := range stems {
		if !slices.Contains(all, s) {
			t.Errorf("HUD route does not serve %s", s)
		}
	}
}
