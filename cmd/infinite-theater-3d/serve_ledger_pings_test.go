// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
)

// TestLedgerPingTypes: an enemy line is "enemy", any other line "location" with its place.
func TestLedgerPingTypes(t *testing.T) {
	ptr := func(v int) *int { return &v }
	three, place := uint64(3), uint32(0x1a8f95f6)
	doc := &replay.ReplayDocument{FrameIntervalMS: 100, Pings: []replay.Ping{
		{T: 1, Event: true, Pinger: ptr(0), Enemy: true, Text: 0xfa73402f, Location: &place},
		{T: 2, Event: true, Pinger: ptr(1), Enemy: true, Kind: &three, Text: 0x34078605},
		{T: 3, Event: true, Pinger: ptr(2), Text: 0x5752b16e, Location: &place},
	}}
	b := &ledgerBuilder{doc: doc, interval: doc.FrameIntervalMS}
	b.pings()
	if len(b.events) != 3 {
		t.Fatalf("events %d, want 3", len(b.events))
	}
	for i, want := range []string{"enemy", "enemy", "location"} {
		if e := b.events[i]; e.Type != want {
			t.Errorf("ping %d: type %q, want %q", i, e.Type, want)
		}
	}
	if b.events[2].Facts["location"] != place || b.events[2].Pos != nil {
		t.Errorf("location ping %+v: want its place and no marker", b.events[2])
	}
}
