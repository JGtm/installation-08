// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package replay

// LOCAL-CHANGE (infinite-theater-3d, nit-hud): the flag layer opens on the DECLARED mode, from
// the facts of film f4a81842 (Oasis, "CTF:BTB", GameVariantCategory 15). Its film reads no
// capture burst (0 bursts, 1 capture, 3 steals), so the three-signal rule refused it and the
// document published no carry at all, while PelicanEcho419 stole the flag at 57.75 s and
// captured it at 102.70 s (his object slot takes 2a392328 at document frame 1750 and drops it at
// 3117).

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/facts/objectives"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// oasisFlagScan is f4a81842's carry: one steal, one capture, no capture burst.
func oasisFlagScan(declared bool) FlagCarryScan {
	return FlagCarryScan{
		Scanned: true,
		Signals: objectives.FlagFilmSignals{Bursts: 0, Captures: 1, Steals: 3, Grabs: 3, Declared: declared},
		Events: []objectives.NamedEvent{
			{TimeMS: 57750, Slot: 12, Stat: objectives.StatFlagSteals},
			{TimeMS: 102700, Slot: 12, Stat: objectives.StatFlagCaptures},
		},
		Identity: objectives.FlatRoundIdentity(map[int]string{12: "pelican"}),
		Spawns:   flagInvariantSpawns(),
		TeamOf:   map[string]int{"pelican": 0},
	}
}

func TestFlagCarriesOasisDeclaredCTFWithoutBurst(t *testing.T) {
	tracks := []Track{flagTestTrack(12, "pelican", 0, 1199, 50, 50)}
	if (objectives.FlagFilmSignals{Bursts: 0, Captures: 1, Steals: 3}).SignalsAgree() {
		t.Fatal("the three-signal rule accepts f4a81842's counts: this test would prove nothing")
	}
	got, cov := buildFlagCarries(oasisFlagScan(true), flagTestCtx(tracks, nil, 1200))
	if cov == nil || !cov.FlagFilm || cov.Carries != 1 {
		t.Fatalf("declared CTF: coverage %+v, want the layer open with 1 carry", cov)
	}
	carried := 0
	for _, f := range got {
		for _, s := range f.Spans {
			if !flagStateCarrying(s.State) {
				continue
			}
			carried++
			if s.T0 < 577 || s.T0 > 578 || s.T1 < 1026 || s.T1 > 1027 {
				t.Errorf("carry frames [%d,%d], want 57.75 s to 102.70 s ([577|578, 1026|1027] at 100 ms/frame)", s.T0, s.T1)
			}
		}
	}
	if carried != 1 {
		t.Errorf("%d carried spans, want 1", carried)
	}

	// The same film, not declared CTF: nothing, whatever its signals say.
	got, cov = buildFlagCarries(oasisFlagScan(false), flagTestCtx(tracks, nil, 1200))
	if len(got) != 0 || cov == nil || cov.FlagFilm {
		t.Errorf("undeclared: %d flags, coverage %+v; want none and flagFilm false", len(got), cov)
	}
}

// TestFlagGateIsTheDeclaredMode: the bake gate and the identity bridge follow the declared mode
// alone. A non-CTF match with every CTF signal stays closed; a CTF match without a burst opens.
func TestFlagGateIsTheDeclaredMode(t *testing.T) {
	rec := func(ms, slot, comp int) types.StatRecord {
		return types.StatRecord{TimeMS: ms, Slot: slot, Comps: map[int]types.StatValue{comp: {A: 1}}}
	}
	ctfRecords := []types.StatRecord{rec(1000, 12, 24), rec(9000, 12, 21)} // a steal, a capture
	cases := []struct {
		name string
		in   FlagInput
		want bool
	}{
		{"declared CTF, no burst (f4a81842)", FlagInput{Scanned: true, ModeDeclared: true, Records: ctfRecords}, true},
		{"not declared CTF, every signal", FlagInput{Scanned: true, Records: ctfRecords, Bursts: []int{9000}}, false},
		{"declared but not scanned", FlagInput{ModeDeclared: true, Records: ctfRecords}, false},
	}
	for _, c := range cases {
		if got := drapeauBalayable(c.in, nil); got != c.want {
			t.Errorf("%s: bake gate %v, want %v", c.name, got, c.want)
		}
		if got := flagFilmSignalsOf(c.in, nil).IsFlagFilm(); got != c.in.ModeDeclared {
			t.Errorf("%s: verdict %v, want the declared mode %v", c.name, got, c.in.ModeDeclared)
		}
	}
}
