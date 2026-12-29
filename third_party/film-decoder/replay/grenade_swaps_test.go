// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// TestGrenadeSwapsAreTheSelectionsSentAlone: a selection without counters is a swap; one with counters stays on
// the grenade axis, and one that names no type, precedes the origin or has no published life is left out.
func TestGrenadeSwapsAreTheSelectionsSentAlone(t *testing.T) {
	deltas := []types.InventoryDelta{
		{Slot: 3, TimestampUS: 900_000, SelRead: true, Sel: 1},
		{Slot: 3, TimestampUS: 1_250_000, SelRead: true, Sel: 1},
		{Slot: 3, TimestampUS: 1_400_000, Grenades: []uint32{1, 1, 0, 0}, SelRead: true, Sel: 1},
		{Slot: 3, TimestampUS: 1_500_000, SelRead: true, Sel: grammar.InventoryDeltaNoSel},
		{Slot: 9, TimestampUS: 1_600_000, SelRead: true, Sel: 1},
		{Slot: 3, TimestampUS: 1_700_000, SelRead: true, Sel: 0},
		{Slot: 3, TimestampUS: 1_800_000},
	}
	got := buildGrenadeSwaps(deltas, map[uint32]bool{3: true}, 1_000_000, 100_000)
	want := []GrenadeSwap{{T: 2, Ms: 250, Slot: 3, Gs: 1}, {T: 7, Ms: 700, Slot: 3, Gs: 0}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("swaps %+v, want %+v", got, want)
	}
	if reads := buildGrenadeReads(nil, deltas, 1_000_000, 100_000); len(reads) != 1 || reads[0].G == nil {
		t.Fatalf("the axis of counters took a record without counters: %+v", reads)
	}
}
