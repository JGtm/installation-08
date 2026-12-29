// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

// grenade_swaps.go — THE PLAYER'S GRENADE SWAPS (LOCAL-CHANGE infinite-theater-3d, 2026-12-29, schema 176). The game
// has one throw button, so a player who carries two types picks the next one first. That choice changes the
// selected grenade (i47, biped-desired-grenade-set) and no counter, so the film sends i47 without i22. The
// grenade axis (grenade_reads.go) is an axis of counters and leaves such a record out; it is published here.
//
// MEASURED on 4 ranked films: 65 records of i47 alone, all 65 a change of the selection. Of 68 throws made with
// two types in hand, the newest selection is the thrown type 36 times without them and 68 times with them.

import (
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// GrenadeSwap is one selection the film sends by itself: the player swapped grenades.
type GrenadeSwap struct {
	// T is the frame, on the axis of Point.T; Ms the film's instant, in milliseconds from the origin.
	T    int    `json:"t"`
	Ms   int64  `json:"ms"`
	Slot uint32 `json:"slot"`
	// Gs is the RANK now selected, an index of ReplayDocument.GrenadeLabels. No omitempty: 0 is the frag.
	Gs int `json:"gs"`
}

// buildGrenadeSwaps publishes the selections sent without counters, for the published lives, in film order.
func buildGrenadeSwaps(deltas []types.InventoryDelta, published map[uint32]bool, origin, step uint64) []GrenadeSwap {
	if step == 0 {
		return nil
	}
	var out []GrenadeSwap
	for _, d := range deltas {
		if d.TimestampUS < origin || d.Grenades != nil || !d.SelRead || d.Sel == grammar.InventoryDeltaNoSel || !published[d.Slot] {
			continue
		}
		out = append(out, GrenadeSwap{T: int((d.TimestampUS - origin) / step), //nolint:gosec // a film's frames
			Ms: int64((d.TimestampUS - origin) / fullRateTimeUnitUS), Slot: d.Slot, Gs: d.Sel}) //nolint:gosec // a film's length
	}
	return out
}
