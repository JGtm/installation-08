// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

// zoom_lives_test.go — LOCAL-CHANGE (infinite-theater-3d, schema 174): a scope outlives the last position record.

import (
	"math"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

func TestALifeRunsToTheSlotsNextBirth(t *testing.T) {
	ms := func(v int64) int64 { return v * int64(testMs) }
	span := func(slot uint32, from, to int64) lifeSpan { return lifeSpan{slot: slot, from: ms(from), to: ms(to)} }
	born := func(slot uint32, at uint64) types.BirthLoadout {
		return types.BirthLoadout{Slot: slot, TimestampUS: at * testMs}
	}
	spans := []lifeSpan{
		span(512, 1000, 9000), span(512, 20_000, 30_000), // a new life, born at 19,990
		span(513, 1000, 9000), span(513, 20_000, 30_000), // one life that stood still for 11 s
		span(514, 1000, 9000), span(514, 20_000, 30_000), // no birth read on this slot
	}
	got := scopeLives(spans, []types.BirthLoadout{born(512, 990), born(512, 19_990), born(513, 990)})
	want := []lifeSpan{
		{slot: 512, from: ms(1000), to: ms(19_990) - 1}, {slot: 512, from: ms(20_000), to: math.MaxInt64},
		{slot: 513, from: ms(1000), to: math.MaxInt64},
		{slot: 514, from: ms(1000), to: ms(20_000) - 1}, {slot: 514, from: ms(20_000), to: math.MaxInt64},
	}
	if len(got) != len(want) {
		t.Fatalf("%d lives, want %d: %+v", len(got), len(want), got)
	}
	for i := range want {
		if got[i].slot != want[i].slot || got[i].from != want[i].from || got[i].to != want[i].to {
			t.Errorf("life %d: %+v, want %+v", i, got[i], want[i])
		}
	}
}

// TestAScopeOutlivesTheLastPosition: the player's last position is at 1500 ms and they stand still in the
// scope after it. The scope stays up, a real hit still takes it, and the slot's next life starts out of it.
func TestAScopeOutlivesTheLastPosition(t *testing.T) {
	const bullet uint32 = 0x0c0ffee0
	zooms := []grammar.ZoomEvent{zoomAtMs(1200, 1)}
	births := []types.BirthLoadout{{Slot: testSlot, TimestampUS: 900 * testMs}, {Slot: testSlot, TimestampUS: 4000 * testMs}}
	spans := []lifeSpan{{slot: testSlot, from: int64(900 * testMs), to: int64(1500 * testMs)},
		{slot: testSlot, from: int64(4010 * testMs), to: int64(9000 * testMs)}}
	still := scopeInputs(testEvo, zooms)
	hit := scopeInputs(testEvo, zooms, hitAtMs(2500, bullet))
	for _, c := range []struct {
		name        string
		in          FilmInputs
		scoped, out []uint64
	}{
		{"standing still keeps the scope, up to the next life", still, []uint64{1300, 1501, 3000, 3900}, []uint64{4000, 4500}},
		{"a hit after the last position takes it", hit, []uint64{1501, 2499}, []uint64{2500, 3000}},
	} {
		lives := scopeLives(spans, births)
		at := buildScopedLookup(c.in.ZoomEvents, lives, descopeHitsOf(c.in, lives), zoomHoldUS)
		for _, ms := range c.scoped {
			if at(testSlot, ms*testMs) == 0 {
				t.Errorf("%s: at %d ms out, want scoped", c.name, ms)
			}
		}
		for _, ms := range c.out {
			if at(testSlot, ms*testMs) != 0 {
				t.Errorf("%s: at %d ms scoped, want out", c.name, ms)
			}
		}
	}
}
