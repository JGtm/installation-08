package replay

// zoom_descope.go — THE SCOPE A HIT TAKES (LOCAL-CHANGE infinite-theater-3d, 2026-12-27).
//
// # THE FILM DOES NOT WRITE THIS EXIT
//
// A player scoped with most precision guns is thrown out of the scope by any hit. The film writes the hit
// (`damage_aftermath`) and no `unit_zoom` exit: over 9 ranked films, the scoped spans of the Bandit Evo
// that no hit touches carry their exit 1750 times in 1775; of the 636 that a hit touches, 15 carry one, all
// on the hit's own tick. The game does not need the message: the function that applies the hit clears the
// zoom on every machine that receives it. So the exit is implied here, at the hit, by the game's own rule
// (Library docs/research/damage-fields.md section 14, read in the executable's hit function 0x140a1b0ec):
//
//  1. the hit took something off: one of the record's amounts is above 0
//     ([types.FilmActionMessage.TookNothingOff]). A gravity lift and the player's own melee write records too;
//  2. the damage does not carry bit 15 of jpt! +0x4c: one installed damage does ([shockOverTime]);
//  3. the weapon in hand carries bit 5 of weap +0x8a8 ([hitTakesScope]).
//
// Without it the span ran on to the next scope-in, or to the hold cap: a player who rescopes for every
// shot of a long fight read as scoped throughout.
//
// # WHAT THE FILM STILL DECIDES
//
//   - An exit read after the hit, with no scope-in between, says the hit left the scope up (a mode that turns
//     the rule off): the read exit wins.
//   - A weapon the film does not name is settled by the next message: a second scope-in proves that the
//     scope was left, and the hit is the one cause the film does not write. A higher level proves nothing
//     either way: a scope-in can go straight to the second level (one of the 2,092 read does).
//
// # A HIT ON A SCOPE MESSAGE'S OWN TICK
//
// The game applies a packet's messages in the order they are written, so a hit written after a scope-in
// takes that scope at once: no span. All 43 such pairs of 12 films are written in that order, and none is
// followed by an exit. A hit written before the scope message of its tick ends the span before it.
//
// # THE ECHO
//
// A hit that lands on a player who still holds the scope is often followed, 4 ticks later, by a scope-in
// that an exit or the next hit ends within 6 ticks (188 of the 197 scope-ins read within 100 ms of such a
// hit). The game never scopes a player back in on a held trigger, they have to let go and press again, so
// that span is not a scope the player saw: it is dropped ([scopeEchoUS]). The 9 that last longer are kept
// as read.
//
// # A CHANGE OF GUN TAKES THE SCOPE TOO (2026-12-28, schema 174)
//
// The function that puts the gun in hand away (0x1407e5548: the unit's weapon in hand, +0x38c into +0x764)
// clears the zoom before anything else and asks for no message (0x1407e5632 to 0x1407e563b, r8 = 0). The
// film agrees: over 151 films a player changes guns 1,713 times with the scope up and no hit before it, and
// 2 of them carry an exit; the next message of 1,423 is a scope-in. So the exit is implied at the change,
// for every gun ([handReads.changes]). No echo follows a change.
//
// After the hit only a scope-in read in the film puts the player back in the scope, however soon it comes:
// the films hold hundreds of lasting Bandit Evo scope-ins sooner than its sight's 0.8 s wait (west +0x248).
// What that wait changes in play is not known, and nothing here depends on it.

import (
	"cmp"
	"slices"
	"sort"

	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// shockOverTime is the Disruptor's shock over time, the one installed damage that leaves the scope up
// (jpt! +0x4c bit 15). The Disruptor's direct hit takes it.
const shockOverTime uint32 = 0x7e6a7461

// scopeEchoUS bounds the echo of a scope a hit took: how soon after the hit it starts, and how long it lasts.
const scopeEchoUS uint64 = 100_000

// hitTakesScope lists the weapons a hit descopes: every installed `weap` whose +0x8a8 has bit 5, 26 of the
// 194 (read 2026-12-27; held to the installed game by TestHitTakesScopeMatchesTheGame). Versions of one gun
// differ, so the key is the weapon's id, never its name.
var hitTakesScope = map[uint32]bool{
	0x00008593: true,
	0x00008594: true,
	0x00008597: true, // the main menu's own
	0x0000d3c6: true,
	0x00016415: true,
	0x0a1992bc: true, // S7 Sniper
	0x0d20c469: true,
	0x1a22fee6: true, // Shock Rifle
	0x26a3092e: true, // a Sentinel Beam
	0x2b1824d5: true, // BR75
	0x2cf2bfd1: true,
	0x3e070217: true, // Vestige Carbine
	0x611bbae4: true,
	0x6acdc44d: true, // Bandit Evo
	0x6ea1b051: true, // VK78 Commando
	0x74c317fd: true,
	0x7ef26779: true, // a Needler
	0x9387a8b9: true,
	0x9ee5ff15: true,
	0xacd151c1: true,
	0xadb78225: true, // Stalker Rifle
	0xdaf193c7: true,
	0xe4fcc0a4: true,
	0xf245fa85: true,
	0xf2746488: true,
	0xfd98554c: true, // VK78 Commando
}

// HitTakesScope says whether a hit throws a player holding the weapon `weap` out of the scope.
func HitTakesScope(weap uint32) bool { return hitTakesScope[weap] }

// descopeHit is a hit, or a change of gun, that takes the scope of the weapon in hand.
type descopeHit struct {
	ts uint64
	// change: the player changed guns; not a hit.
	change bool
	// unnamed: the film does not say which weapon is in hand.
	unnamed bool
	// beforeZoom: a scope message of the same tick is written after it.
	beforeZoom bool
}

// descopeHits holds, by slot, the hits that can take the scope, sorted by instant. Nil takes none.
type descopeHits map[uint32][]descopeHit

// first is the first hit of the slot written after the scope message at `after` and before the one at
// `before` (0: no bound). `left` says that the film proves the scope was left before the next message, which
// settles a weapon the film does not name.
func (h descopeHits) first(slot uint32, after, before uint64, left bool) (descopeHit, bool) {
	hs := h[slot]
	for i := sort.Search(len(hs), func(i int) bool { return hs[i].ts >= after }); i < len(hs); i++ {
		if hs[i].ts == after && hs[i].beforeZoom {
			continue
		}
		if before != 0 && (hs[i].ts > before || hs[i].ts == before && !hs[i].beforeZoom) {
			break
		}
		if !hs[i].unnamed || left {
			return hs[i], true
		}
	}
	return descopeHit{}, false
}

// descopeHitsOf keeps the hits on a life whose weapon in hand loses its scope to them, and its changes of gun.
func descopeHitsOf(in FilmInputs, lives []lifeSpan) descopeHits {
	hands := handReadsOf(in)
	ends := finsDeVieParSlot(lives)
	out := descopeHits{}
	for _, m := range in.Actions {
		if m.Genre != types.FilmActionDamage || !m.HasActor || m.TookNothingOff() ||
			m.HasSource && m.Source == shockOverTime {
			continue
		}
		weap, named := hands.at(m.Actor.Slot, m.TimestampUS, ends[m.Actor.Slot])
		if named && !HitTakesScope(weap) {
			continue
		}
		out[m.Actor.Slot] = append(out[m.Actor.Slot], descopeHit{ts: m.TimestampUS, unnamed: !named, beforeZoom: m.BeforeZoom})
	}
	for slot := range hands {
		for _, ts := range hands.changes(slot, ends[slot]) {
			// a scope-in on the change's own tick is the new gun's
			out[slot] = append(out[slot], descopeHit{ts: ts, change: true, beforeZoom: true})
		}
	}
	for _, hs := range out {
		slices.SortStableFunc(hs, func(a, b descopeHit) int { return cmp.Compare(a.ts, b.ts) })
	}
	return out
}

// handRead is one dated fact about a slot's hand.
type handRead struct {
	ts   uint64
	kind handReadKind
	// place is the weapon place the fact is about (handSets, handDraws).
	place int
	// weap is the weapon (handSets, handFires); 0 or the empty sentinel for an empty place.
	weap uint32
}

type handReadKind uint8

const (
	handSets  handReadKind = iota // a place holds a weapon (birth loadout, held weapon change)
	handDraws                     // the place in hand changes (desired weapon set)
	handFires                     // a shot names the weapon in hand
)

// handReads holds the facts by slot, sorted by instant.
type handReads map[uint32][]handRead

// handReadsOf gathers what the film says of each slot's hand.
func handReadsOf(in FilmInputs) handReads {
	out := handReads{}
	for _, b := range in.BirthLoadouts {
		for _, w := range b.Weapons {
			out[b.Slot] = append(out[b.Slot], handRead{ts: b.TimestampUS, kind: handSets, place: w.Emplacement, weap: w.Family})
		}
	}
	for _, c := range in.WeaponChanges {
		out[c.Slot] = append(out[c.Slot], handRead{ts: c.TimestampUS, kind: handSets, place: c.Emplacement, weap: c.Family})
	}
	for _, d := range in.DrawnWeapons {
		out[d.Slot] = append(out[d.Slot], handRead{ts: d.TimestampUS, kind: handDraws, place: int(d.Principal)})
	}
	for _, f := range in.Fire {
		if weap := uint32(f.WeaponID >> 32); f.Unit.Present && weap != 0 { //nolint:gosec // high half of 64 bits
			out[f.Unit.Slot] = append(out[f.Unit.Slot], handRead{ts: f.TimestampUS, kind: handFires, weap: weap})
		}
	}
	for _, rs := range out {
		slices.SortStableFunc(rs, func(a, b handRead) int { return cmp.Compare(a.ts, b.ts) })
	}
	return out
}

// at is the weapon in hand of the slot at `ts`, within the life that `ends` (the slot's life ends, sorted)
// puts there: the last shot since the hand last changed, else the weapon of the place in hand (place 0 at
// birth), else the next shot when nothing changes the hand before it. False when none of them names it.
func (h handReads) at(slot uint32, ts uint64, ends []uint64) (uint32, bool) {
	rs := h[slot]
	i := 0
	if k := sort.Search(len(ends), func(k int) bool { return ends[k] >= ts }); k > 0 {
		i = sort.Search(len(rs), func(i int) bool { return rs[i].ts > ends[k-1] })
	}
	places := map[int]uint32{}
	place, fired := 0, uint32(0)
	for ; i < len(rs) && rs[i].ts <= ts; i++ {
		switch r := rs[i]; r.kind {
		case handSets:
			places[r.place] = r.weap
			if r.place == place {
				fired = 0
			}
		case handDraws:
			place, fired = r.place, 0
		case handFires:
			fired = r.weap
		}
	}
	if fired != 0 {
		return fired, true
	}
	if w := places[place]; w != 0 && w != emptyWeaponPlace {
		return w, true
	}
	end := finApres(ends, ts)
	if i < len(rs) && rs[i].kind == handFires && (end == 0 || rs[i].ts <= end) {
		return rs[i].weap, true
	}
	return 0, false
}

// changes lists the instants at which the slot's hand gets another gun: the place in hand changes, or the
// place in hand holds another weapon. Each life of `ends` starts with place 0 in hand.
func (h handReads) changes(slot uint32, ends []uint64) []uint64 {
	var out []uint64
	places := map[int]uint32{}
	place, life := 0, 0
	for _, r := range h[slot] {
		for life < len(ends) && r.ts > ends[life] {
			life++
			clear(places)
			place = 0
		}
		switch r.kind {
		case handSets:
			if had := places[r.place]; r.place == place && had != 0 && had != r.weap {
				out = append(out, r.ts)
			}
			places[r.place] = r.weap
		case handDraws:
			if r.place >= 0 && r.place != place { // -1: the film names none
				out = append(out, r.ts)
				place = r.place
			}
		}
	}
	return out
}

// emptyWeaponPlace is the weapon id of an empty place.
const emptyWeaponPlace uint32 = 0xffffffff
