// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

// zoom_reads.go — THE SCOPE MESSAGES AS THE FILM WRITES THEM (LOCAL-CHANGE infinite-theater-3d, 2026-12-27,
// schema 172). A track point's `s` is the outcome of a rule: the messages, the hits that take the scope
// (zoom_descope.go), the hold cap, the end of the life. These are the messages alone, so a reader can say why
// a scope ended without opening the film.

import "github.com/JGtm/halo-infinite-film-decoder/internal/grammar"

// ZoomRead is one `unit_zoom` message on a published life.
type ZoomRead struct {
	// T is the frame, on the axis of Point.T; Ms the film's instant, in milliseconds from the origin.
	T    int    `json:"t"`
	Ms   int64  `json:"ms"`
	Slot uint32 `json:"slot"`
	// L is the zoom level the message gives: 0 is out of the scope.
	L int `json:"l"`
}

// buildZoomReads publishes the scope messages of the published lives, in the order read.
func buildZoomReads(events []grammar.ZoomEvent, published map[uint32]bool, origin, step uint64) []ZoomRead {
	if step == 0 {
		return nil
	}
	var out []ZoomRead
	for _, e := range events {
		if e.TimestampUS < origin || !published[e.Slot] {
			continue
		}
		out = append(out, ZoomRead{T: int((e.TimestampUS - origin) / step), //nolint:gosec // a film's frames
			Ms: int64((e.TimestampUS - origin) / fullRateTimeUnitUS), Slot: e.Slot, L: e.Level}) //nolint:gosec // a film's length
	}
	return out
}
