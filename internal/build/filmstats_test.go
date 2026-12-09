// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// grow appends one zero element to a slice whose element type lives in an internal package of
// the decoder (killsource.BotEntry, killsource.Kill): their fields are exported, their type
// name is not reachable from here.
func grow(slicePtr any) {
	v := reflect.ValueOf(slicePtr).Elem()
	v.Set(reflect.Append(v, reflect.Zero(v.Type().Elem())))
}

func declaredBots() *decfilm.Result {
	var r decfilm.Result
	grow(&r.Roster.Bots)
	b := &r.Roster.Bots[0]
	b.Slot, b.BotID, b.Name = 2, 5, "343 Colson"
	team := -1
	b.Team = &team
	grow(&b.Declarations)
	b.Declarations[0].FromUS, b.Declarations[0].ToUS = 1_000, 0
	return &r
}

// TestBotsOfProjectsDeclaredBots: a declared bot reaches the replay assembly with the decoder's
// bot suffix, its bid read from the film, its declaration and its team.
func TestBotsOfProjectsDeclaredBots(t *testing.T) {
	got := botsOf(declaredBots())
	if len(got) != 1 {
		t.Fatalf("bots = %d, want 1", len(got))
	}
	b := got[0]
	if b.FilmIndex != 2 || b.Name != "343 Colson [bot]" || b.Bid() != "bid(5.0)" {
		t.Fatalf("bot = %+v (bid %q)", b, b.Bid())
	}
	if len(b.Declarations) != 1 || b.Declarations[0] != [2]uint64{1_000, 0} || b.Team == nil || *b.Team != -1 {
		t.Fatalf("declarations/team = %v / %v", b.Declarations, b.Team)
	}
	if botsOf(nil) != nil {
		t.Fatal("no kill decode must give no bots")
	}
}

// TestBotDeathInstantsKeysBotVictimsByBid: a kill on a bot dates that bot's death under its
// bid; a kill on a human is the death feed's business, not this one's.
func TestBotDeathInstantsKeysBotVictimsByBid(t *testing.T) {
	r := declaredBots()
	grow(&r.Kills)
	grow(&r.Kills)
	r.Kills[0].TimeMS, r.Kills[0].Victim = 20_000, "343 Colson [bot]"
	r.Kills[1].TimeMS, r.Kills[1].Victim = 30_000, "SomeHuman"
	got := botDeathInstants(r)
	want := []types.DeathInstant{{XUID: "bid(5.0)", TimeMS: 20_000}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("bot deaths = %+v, want %+v", got, want)
	}
}

// TestSlotTotalsLastValuePerRoundSummed: a match total is the sum of each round's LAST
// counter values, never a passing higher value.
func TestSlotTotalsLastValuePerRoundSummed(t *testing.T) {
	rec := func(ms, round int, k, d, a int64) types.StatRecord {
		return types.StatRecord{TimeMS: ms, Slot: 12, Round: round, Comps: map[int]types.StatValue{
			statKillsComp: {A: k, B: d}, statAssistsComp: {A: a},
		}}
	}
	recs := []types.StatRecord{
		rec(300, 0, 5, 4, 35), // out of time order on purpose
		rec(100, 0, 2, 1, 60), // a passing value: the round ends at 35
		rec(500, 1, 3, 2, 1),
	}
	got := slotTotals(recs)[12]
	if got != [3]int{8, 6, 36} {
		t.Fatalf("totals = %v, want [8 6 36]", got)
	}
}
