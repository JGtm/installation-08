// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
)

const (
	ledgerSlotReuseFirst  = "1000000000000001"
	ledgerSlotReuseSecond = "1000000000000002"
)

// ledgerSlotReuse is a minimal document where one slot (514) carries two lives of two different
// players at disjoint windows: ledgerSlotReuseFirst owns it from frame 100 to 200, and
// ledgerSlotReuseSecond owns it from frame 300 to 400. A shot fired by slot 514 at frame 350
// falls inside the SECOND life's window, so it must be attributed to ledgerSlotReuseSecond, not
// to whichever Track happens to be last in doc.Tracks.
func ledgerSlotReuse(tracksOrder []int) *replay.ReplayDocument {
	first := replay.Track{Slot: 514, Team: 0, XUID: ledgerSlotReuseFirst, StartFrame: 100, EndFrame: 200,
		Points: []replay.Point{{T: 100, X: 0, Y: 0}, {T: 200, X: 0, Y: 0}}}
	second := replay.Track{Slot: 514, Team: 1, XUID: ledgerSlotReuseSecond, StartFrame: 300, EndFrame: 400,
		Points: []replay.Point{{T: 300, X: 10, Y: 10}, {T: 400, X: 10, Y: 10}}}
	all := []replay.Track{first, second}
	tracks := make([]replay.Track, len(tracksOrder))
	for i, idx := range tracksOrder {
		tracks[i] = all[idx]
	}
	return &replay.ReplayDocument{
		MatchID:         "slot-reuse-test",
		FrameIntervalMS: 33,
		Tracks:          tracks,
		Shots:           []replay.Shot{{T: 350, Slot: 514, X: 10, Y: 10, Weapon: "0x1A22FEE642C9679F"}},
	}
}

// TestLedgerShotOwnerPicksLifeAtShotFrame is the regression for the shot-owner bug: a slot
// reused by a later life must not steal a shot that falls inside an EARLIER life's window, and
// the earlier life must not steal one that falls inside a LATER life's window either way the
// document happens to order its Tracks.
func TestLedgerShotOwnerPicksLifeAtShotFrame(t *testing.T) {
	for _, order := range [][]int{{0, 1}, {1, 0}} {
		doc := ledgerSlotReuse(order)
		out := buildLedger(doc, nil, 0)
		var shot *ledgerEvent
		for i := range out.Events {
			if out.Events[i].Kind == "shot" {
				shot = &out.Events[i]
			}
		}
		if shot == nil {
			t.Fatalf("order %v: no shot event built", order)
		}
		if shot.Actor == nil || shot.Actor.XUID != ledgerSlotReuseSecond {
			got := "<nil>"
			if shot.Actor != nil {
				got = shot.Actor.XUID
			}
			t.Fatalf("order %v: shot at frame 350 attributed to xuid %q, want the second life %q (the one alive at that frame)",
				order, got, ledgerSlotReuseSecond)
		}
	}
}
