// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

// filmstats.go — the scoreboard lines of a match without match stats, read from the film. A
// imported film has no API match: no stats.json, so the score curve had no lines to pair the film's
// statborg entity records with, and the document published no score layer (the viewer's
// scoreboard reads that layer).
//
// The film carries every player's counters itself: each statborg entity slot replicates its
// player's kills, deaths and assists (comp 2 A/B, comp 3 A). What it lacks is WHO the slot is.
// That comes from the death-instant bridge (decfilm.SlotIdentityByDeaths): a slot's deaths
// counter must rise at the instants the film records that player's deaths. Humans' deaths come
// from the death feed (xuid); a bot's from the kills the kill decode publishes on it (its
// BOT_METADATA id, `bid(N.0)`, the form the API gives a bot). The bridge needs only part of a
// player's deaths to coincide (bot-on-bot deaths are in no feed) and refuses a slot whose best
// match is not clearly ahead.
//
// Counting the lines from the kill feed instead does not work: the feed is human-only, so on
// the match 016cf7ba every bot had 7 to 13 kills there against 48 to 66 in its own counter,
// and no triple paired.
//
// Only lines and the roster come from here, never teams: a team is what the film's player table
// writes (the document's roster), not something a counter tells.

import (
	"sort"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// statborg components of the base counters (decoder objectives/slotidentity.go): kills in
// comp 2 A, deaths in comp 2 B, assists in comp 3 A.
const (
	statKillsComp   = 2
	statAssistsComp = 3
)

// filmLines returns one line per statborg slot the death-instant bridge names, with the
// slot's own counters, and the roster of their ids. Nil when nothing is named.
func filmLines(recs []types.StatRecord, deaths []types.Death, ks *decfilm.Result) ([]types.PlayerLine, []uint64) {
	if len(recs) == 0 {
		return nil, nil
	}
	ident := decfilm.SlotIdentityByDeaths(recs, append(deathInstants(deaths), botDeathInstants(ks)...))
	if len(ident) == 0 {
		return nil, nil
	}
	lines := slotLines(recs, ident)
	ids := make([]string, 0, len(lines))
	for _, l := range lines {
		ids = append(ids, l.XUID)
	}
	return lines, replay.RosterXUIDsOf(ids)
}

// slotLines is one line per named statborg slot, with the slot's own counters, in slot order.
func slotLines(recs []types.StatRecord, ident map[int]string) []types.PlayerLine {
	totals := slotTotals(recs)
	lines := make([]types.PlayerLine, 0, len(ident))
	slots := make([]int, 0, len(ident))
	for slot := range ident {
		slots = append(slots, slot)
	}
	sort.Ints(slots) // a reproducible document: never the map's order
	for _, slot := range slots {
		t := totals[slot]
		lines = append(lines, types.PlayerLine{XUID: ident[slot], Kills: t[0], Deaths: t[1], Assists: t[2]})
	}
	return lines
}

// botDeathInstants are the bot deaths the kill decode publishes (a bot killed by a human, the
// victim named from BOT_METADATA), keyed by the bot's `bid(N.0)`.
func botDeathInstants(ks *decfilm.Result) []types.DeathInstant {
	if ks == nil {
		return nil
	}
	bid := map[string]string{}
	for _, b := range ks.Roster.Bots {
		id := replay.BotIdentity{BotID: b.BotID, BotIDLu: true}.Bid()
		bid[b.Name] = id
		bid[b.Name+decfilm.BotSuffix] = id
	}
	var out []types.DeathInstant
	for _, k := range ks.Kills {
		if id, ok := bid[k.Victim]; ok {
			out = append(out, types.DeathInstant{XUID: id, TimeMS: k.TimeMS})
		}
	}
	return out
}

// slotTotals sums each slot's counters over the rounds: a counter restarts at zero each round,
// so a match total is the sum of each round's LAST value (not its highest: a component can
// carry a passing value, 016cf7ba's slot 12 assists read 60 once and end at 35).
func slotTotals(recs []types.StatRecord) map[int][3]int {
	type key struct{ slot, round int }
	ordered := append([]types.StatRecord(nil), recs...)
	sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].TimeMS < ordered[j].TimeMS })
	top := map[key][3]int64{}
	for _, r := range ordered {
		k := key{r.Slot, r.Round}
		v := top[k]
		if c, ok := r.Comps[statKillsComp]; ok {
			v[0], v[1] = c.A, c.B
		}
		if c, ok := r.Comps[statAssistsComp]; ok {
			v[2] = c.A
		}
		top[k] = v
	}
	out := map[int][3]int{}
	for k, v := range top {
		t := out[k.slot]
		for i := range t {
			t[i] += int(v[i])
		}
		out[k.slot] = t
	}
	return out
}
