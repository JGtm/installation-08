// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

// zoom_lives.go — THE LIVES THE SCOPE RULES READ (LOCAL-CHANGE infinite-theater-3d, 2026-12-28, schema 174).
//
// buildLifeSpans ends a life at its last position record. A player who stands still sends none, for up to
// several seconds before they die, and the points held there (tracks_vitales_seules.go) are still that life:
// ending the scope at the last position dropped it while the player was scoped in, and a hit after it found
// no weapon in hand, so it did not take the scope. A hole of 5 s in the positions is no death either.
//
// The film writes when a slot's next life begins: its birth record. So a life runs to the instant before the
// slot's next birth, and the slot's last life has no end. Nothing is published after a death, so a span that
// runs past one is on no point.

import (
	"log/slog"
	"math"
	"slices"

	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// scopeLives turns the position spans of each slot (sorted by slot, then instant) into lives that end where
// the next one begins. A hole that holds no birth joins the two spans; a slot with no birth read at all keeps
// its holes as ends, each just before the next position.
func scopeLives(spans []lifeSpan, births []types.BirthLoadout) []lifeSpan {
	born := map[uint32][]int64{}
	for _, b := range births {
		born[b.Slot] = append(born[b.Slot], int64(b.TimestampUS)) //nolint:gosec // a film's clock
	}
	for _, bs := range born {
		slices.Sort(bs)
	}
	var out []lifeSpan
	joined, unread := 0, 0
	for _, l := range spans {
		if n := len(out); n > 0 && out[n-1].slot == l.slot {
			last := &out[n-1]
			bs := born[l.slot]
			i, _ := slices.BinarySearch(bs, last.to+1) // the first birth after the last position
			switch {
			case i < len(bs) && bs[i] <= l.from:
				last.to = bs[i] - 1
			case len(bs) > 0:
				last.to = l.to
				joined++
				continue
			default:
				last.to = l.from - 1
				unread++
			}
		}
		out = append(out, l)
	}
	for i := range out {
		if i+1 == len(out) || out[i+1].slot != out[i].slot {
			out[i].to = math.MaxInt64
		}
	}
	slog.Info("replay: lives for the scope", "spans", len(spans), "lives", len(out), "births", len(births),
		"holesInALife", joined, "holesWithNoBirthRead", unread)
	return out
}
