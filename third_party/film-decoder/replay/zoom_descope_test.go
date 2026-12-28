package replay

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

const (
	testEvo      uint32 = 0x6acdc44d // Bandit Evo: a hit takes its scope
	testSidekick uint32 = 0xf408190f // Mk50 Sidekick: it does not
	testMs       uint64 = 1000
	testSlot     uint32 = 512
)

func zoomAtMs(ms uint64, level int) grammar.ZoomEvent {
	return grammar.ZoomEvent{TimestampUS: ms * testMs, Slot: testSlot, Level: level}
}

func hitAtMs(ms uint64, src uint32) types.FilmActionMessage {
	return types.FilmActionMessage{TimestampUS: ms * testMs, Genre: types.FilmActionDamage,
		Actor: types.LifeKey{Slot: testSlot}, HasActor: true, Source: src, HasSource: true}
}

// amounts gives a hit its two amounts, as the film's codes.
func amounts(m types.FilmActionMessage, a, b uint8, negative bool) types.FilmActionMessage {
	m.Amounts, m.NegativeAmounts, m.HasAmounts = [2]uint8{a, b}, negative, true
	return m
}

// beforeZoom marks a hit written before the scope message of its own tick.
func beforeZoom(m types.FilmActionMessage) types.FilmActionMessage {
	m.BeforeZoom = true
	return m
}

// scopeInputs is one life, born at 1 ms with `weap` in place 0 (0: the film does not say).
func scopeInputs(weap uint32, zooms []grammar.ZoomEvent, hits ...types.FilmActionMessage) FilmInputs {
	in := FilmInputs{ZoomEvents: zooms, Actions: hits}
	if weap != 0 {
		in.BirthLoadouts = []types.BirthLoadout{{TimestampUS: testMs, Slot: testSlot,
			Weapons: []types.BirthWeapon{{Emplacement: 0, Family: weap}, {Emplacement: 1, Family: testSidekick}}}}
	}
	return in
}

// TestAChangeOfGunTakesTheScope: the game clears the zoom when it puts the gun in hand away, and the film
// writes no exit (LOCAL-CHANGE infinite-theater-3d, schema 174).
func TestAChangeOfGunTakesTheScope(t *testing.T) {
	draw := func(ms uint64, place int8) types.DrawnWeaponRead {
		return types.DrawnWeaponRead{TimestampUS: ms * testMs, Slot: testSlot, Principal: place, Second: -1}
	}
	lives := []lifeSpan{{slot: testSlot, from: int64(testMs), to: int64(60_000 * testMs)}}
	for _, c := range []struct {
		name        string
		weap        uint32
		zooms       []grammar.ZoomEvent
		draws       []types.DrawnWeaponRead
		scoped, out []uint64
	}{
		{"out at the change, for a gun a hit does not descope too", testSidekick,
			[]grammar.ZoomEvent{zoomAtMs(1000, 1)}, []types.DrawnWeaponRead{draw(1300, 1)},
			[]uint64{1000, 1299}, []uint64{1300, 2000, 4000}},
		{"the new gun's own scope-in is kept, however short", testEvo,
			[]grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1350, 1), zoomAtMs(1400, 0)}, []types.DrawnWeaponRead{draw(1300, 1)},
			[]uint64{1200, 1350, 1390}, []uint64{1300, 1340, 1500}},
		{"a scope-in on the change's own tick is the new gun's", testEvo,
			[]grammar.ZoomEvent{zoomAtMs(1300, 1), zoomAtMs(1900, 0)}, []types.DrawnWeaponRead{draw(1300, 1)},
			[]uint64{1300, 1800}, []uint64{2000}},
		{"the same place again is no change", testEvo,
			[]grammar.ZoomEvent{zoomAtMs(1000, 1)}, []types.DrawnWeaponRead{draw(1300, 0), draw(1400, -1)},
			[]uint64{1300, 1400, 2000}, nil},
		{"an exit read after the change says the scope was still up", testEvo,
			[]grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1500, 0)}, []types.DrawnWeaponRead{draw(1300, 1)},
			[]uint64{1300, 1400}, []uint64{1600}},
	} {
		in := scopeInputs(c.weap, c.zooms)
		in.DrawnWeapons = c.draws
		at := buildScopedLookup(in.ZoomEvents, lives, descopeHitsOf(in, lives), zoomHoldUS)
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

	// A gun picked up into the place in hand is another gun; one into the other place is not.
	in := scopeInputs(testEvo, nil)
	in.WeaponChanges = append(in.WeaponChanges,
		types.HeldWeaponChange{TimestampUS: 2000 * testMs, Slot: testSlot, Emplacement: 1, Family: testEvo},
		types.HeldWeaponChange{TimestampUS: 3000 * testMs, Slot: testSlot, Emplacement: 0, Family: testSidekick})
	if got := handReadsOf(in).changes(testSlot, []uint64{60_000 * testMs}); len(got) != 1 || got[0] != 3000*testMs {
		t.Errorf("changes of gun: %v, want one at 3000 ms", got)
	}
}

func TestAHitTakesTheScope(t *testing.T) {
	const (
		bullet   uint32 = 0x1234
		lift     uint32 = 0xd9dbf765 // a gravity lift's push
		ownMelee uint32 = 0x000027cd // the record a player's own melee writes on them
	)
	rescope := []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}
	lives := []lifeSpan{{slot: testSlot, from: int64(testMs), to: int64(60_000 * testMs)}}
	cases := []struct {
		name string
		in   FilmInputs
		// scoped and out are instants (ms) the lookup must read at a level, and at none.
		scoped, out []uint64
	}{
		{"a rescope for each shot: out from the hit to the next scope-in",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1000, 1299, 2000, 2500}, []uint64{1300, 1999, 2700}},
		{"no message after the hit: out at the hit, not at the hold cap",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1)}, hitAtMs(1300, bullet)),
			[]uint64{1200}, []uint64{1300, 2000}},
		{"a weapon without the switch keeps its scope",
			scopeInputs(testSidekick, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1299, 1300, 1900}, nil},
		{"the shock over time leaves the scope up",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}, hitAtMs(1300, shockOverTime)),
			[]uint64{1300, 1900}, nil},
		{"an exit read after the hit says the scope was still up",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1300, 1900}, []uint64{2100}},
		{"a hit that took something off, by either amount, takes the scope",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1300, bullet), 0, 1, false)),
			[]uint64{1200, 2000}, []uint64{1300, 1900}},
		{"a lift contact that took nothing off leaves the scope up",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1300, lift), 0, 0, false)),
			[]uint64{1300, 1900, 2000}, []uint64{2700}},
		{"a lift contact that did take something off takes it: the amounts decide, not the source",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1300, lift), 1, 0, false)),
			[]uint64{1200, 2000}, []uint64{1300, 1900}},
		{"the player's own melee record at 0 leaves the scope up",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1300, ownMelee), 0, 0, false)),
			[]uint64{1300, 1900, 2000}, []uint64{2700}},
		{"negative amounts leave the scope up",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1300, bullet), 4, 4, true)),
			[]uint64{1300, 1900, 2000}, []uint64{2700}},
		{"a real hit after an empty record takes the scope at the real hit",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1100, lift), 0, 0, false), amounts(hitAtMs(1500, bullet), 3, 0, false)),
			[]uint64{1100, 1499, 2000}, []uint64{1500, 1900}},
		{"the shock over time leaves the scope up, whatever it took off",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1300, shockOverTime), 2, 0, false)),
			[]uint64{1300, 1900}, nil},
		{"an empty record is no hit before an echo: the short scope-in after it is kept",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1366, 1), zoomAtMs(1383, 0)}, amounts(hitAtMs(1300, lift), 0, 0, false)),
			[]uint64{1370}, []uint64{1400}},
		{"a hit written after the scope-in of its own tick takes it at once",
			scopeInputs(testEvo, rescope, amounts(hitAtMs(1000, bullet), 0, 3, false)),
			[]uint64{2000}, []uint64{1000, 1100, 1900}},
		{"a hit written before the scope-in of its own tick leaves it",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1600, 0)}, beforeZoom(amounts(hitAtMs(1000, bullet), 0, 3, false))),
			[]uint64{1000, 1500}, []uint64{1700}},
		{"a hit written before the next scope-in of its tick ends the span before it",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1500, 1), zoomAtMs(1900, 0)}, beforeZoom(hitAtMs(1500, bullet))),
			[]uint64{1000, 1499, 1500, 1800}, []uint64{2000}},
		{"a step to the second level on a real hit's tick is lost, and a lift after it changes nothing",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1200, 2), zoomAtMs(2150, 1)},
				amounts(hitAtMs(1200, bullet), 1, 0, false), amounts(hitAtMs(1249, lift), 0, 0, false)),
			[]uint64{1100, 2200}, []uint64{1200, 1300, 2000}},
		{"a scope-in straight to the second level is a scope-in",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 2), zoomAtMs(2600, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1200, 2000}, []uint64{1300, 1900}},
		{"the echo of a held scope is no scope-in",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1366, 1), zoomAtMs(1383, 0), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1200, 2000}, []uint64{1300, 1366, 1375, 1900}},
		{"a scope-in that lasts is kept however soon it comes",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1366, 1), zoomAtMs(1900, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1366, 1800}, []uint64{1310, 2000}},
		{"a short scope-in with no hit before it is kept",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1033, 0)}),
			[]uint64{1010}, []uint64{1100}},
		{"a scope-in written twice on one tick is one: it ends at the exit, not at the hold cap",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1000, 1), zoomAtMs(2000, 0), zoomAtMs(8000, 1)}),
			[]uint64{1000, 1900, 8000}, []uint64{2100, 4400}},
		{"a scope-in written twice on a hit's tick is taken at once",
			scopeInputs(testEvo, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(1000, 1), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}, hitAtMs(1000, bullet)),
			[]uint64{2000}, []uint64{1000, 1100, 1900}},
		{"an unnamed weapon: the second scope-in proves the scope was left",
			scopeInputs(0, []grammar.ZoomEvent{zoomAtMs(1000, 1), zoomAtMs(2000, 1), zoomAtMs(2600, 0)}, hitAtMs(1300, bullet)),
			[]uint64{1200, 2000}, []uint64{1300, 1900}},
		{"an unnamed weapon with nothing after the hit keeps the old bound",
			scopeInputs(0, []grammar.ZoomEvent{zoomAtMs(1000, 1)}, hitAtMs(1300, bullet)),
			[]uint64{1300, 4000}, []uint64{5000}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			at := buildScopedLookup(c.in.ZoomEvents, lives, descopeHitsOf(c.in, lives), zoomHoldUS)
			for _, ms := range c.scoped {
				if at(testSlot, ms*testMs) == 0 {
					t.Errorf("at %d ms: out, want scoped", ms)
				}
			}
			for _, ms := range c.out {
				if l := at(testSlot, ms*testMs); l != 0 {
					t.Errorf("at %d ms: level %d, want out", ms, l)
				}
			}
		})
	}
}

func TestTheWeaponInHandAtAHit(t *testing.T) {
	const slot = testSlot
	in := scopeInputs(testEvo, nil)
	in.DrawnWeapons = []types.DrawnWeaponRead{{TimestampUS: 2000 * testMs, Slot: slot, Principal: 1, Second: -1},
		{TimestampUS: 4000 * testMs, Slot: slot, Principal: 0, Second: -1}}
	in.WeaponChanges = []types.HeldWeaponChange{{TimestampUS: 5000 * testMs, Slot: slot, Emplacement: 0, Family: 0x2b1824d5}}
	in.Fire = []grammar.FireEvent{{TimestampUS: 9500 * testMs, Unit: grammar.UnitRef{Present: true, Slot: slot}, WeaponID: 0x0a1992bc << 32}}
	ends := []uint64{8000 * testMs, 60_000 * testMs}
	hands := handReadsOf(in)
	for _, c := range []struct {
		ms    uint64
		want  uint32
		named bool
	}{
		{1000, testEvo, true}, {3000, testSidekick, true}, {4500, testEvo, true}, {6000, 0x2b1824d5, true},
		{9000, 0x0a1992bc, true}, // the next life: no loadout read, its first shot names the hand
	} {
		if got, named := hands.at(slot, c.ms*testMs, ends); got != c.want || named != c.named {
			t.Errorf("at %d ms: %08x (named %v), want %08x", c.ms, got, named, c.want)
		}
	}
	if _, named := hands.at(slot+1, 1000*testMs, nil); named {
		t.Error("a slot the film says nothing of has a named weapon")
	}
}
