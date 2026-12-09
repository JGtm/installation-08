// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d): the translocator device's activation clip effect events.

package himap

import (
	"context"
	"testing"
)

// TestTranslocatorDeviceClipEffects: the device graph jmad 2ec1ad99 (scen 6ca1d4c1) inherits two
// activation clips (#5eb2a3de) that fire effe fbe195c5 at frame 10 on marker 1a50b03a, then effe
// 22e2ca4b at b3f6c033 (frame 99 in any/rifle, 96 in any/any): infinite-library
// equipment-activate-effects.md 7.3, read there through /api/graphs/2ec1ad99/clips.
func TestTranslocatorDeviceClipEffects(t *testing.T) {
	a := padArsenal(t)
	gs, err := a.GraphesDepuis(context.Background(), 0x2ec1ad99)
	if err != nil {
		t.Fatal(err)
	}
	found := map[int]bool{}
	for _, g := range gs.Tous() {
		for _, anim := range g.Animations {
			ev := g.EffectEvents(anim.Rang)
			if len(ev) == 0 {
				continue
			}
			t.Logf("graph %08x anim %d (%08x, %d frames, 60Hz %v): %+v", g.ID, anim.Rang, anim.Nom, anim.Images, anim.CreeeA60Hz(), ev)
			if len(ev) == 2 && ev[0] == (ClipEffectEvent{Frame: 10, Effect: 0xfbe195c5, Marker: 0x1a50b03a}) && ev[1].Effect == 0x22e2ca4b && ev[1].Marker == 0xb3f6c033 {
				found[ev[1].Frame] = true
			}
		}
	}
	if !found[99] || !found[96] {
		t.Fatalf("want the two activation clips (burst at frames 99 and 96), got %v", found)
	}
}
