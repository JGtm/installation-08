// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
)

// roundTransitionsFixture is testdata/round_transitions.json, the fixture the web's
// roundsLogic.test.ts reads too.
type roundTransitionsFixture struct {
	Cases []struct {
		Name        string       `json:"name"`
		Doc         roundTestDoc `json:"doc"`
		Transitions []struct {
			EndedIndex int `json:"endedIndex"`
			Frame      int `json:"frame"`
			Start      int `json:"start"`
		} `json:"transitions"`
	} `json:"cases"`
}

// roundTestDoc reads a fixture document. The fixture writes the round clock in the shape the web
// draws from (`points` of remainingS / limitS / rate); the published document carries the same
// readings as a list of samples (left / limit / state), which this puts them into.
type roundTestDoc struct{ replay.ReplayDocument }

func (d *roundTestDoc) UnmarshalJSON(raw []byte) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return err
	}
	var clock struct {
		Points []struct {
			T          int     `json:"t"`
			RemainingS float64 `json:"remainingS"`
			LimitS     float64 `json:"limitS"`
			Rate       int     `json:"rate"`
		} `json:"points"`
	}
	if c, ok := fields["roundClock"]; ok {
		if err := json.Unmarshal(c, &clock); err != nil {
			return err
		}
		delete(fields, "roundClock")
	}
	rest, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(rest, &d.ReplayDocument); err != nil {
		return err
	}
	for _, p := range clock.Points {
		d.RoundClock = append(d.RoundClock, replay.ClockSample{T: p.T, Left: p.RemainingS, Limit: p.LimitS, State: p.Rate})
	}
	return nil
}

func loadRoundTransitionsFixture(t *testing.T) roundTransitionsFixture {
	t.Helper()
	raw, err := os.ReadFile("testdata/round_transitions.json")
	if err != nil {
		t.Fatal(err)
	}
	var f roundTransitionsFixture
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Cases) == 0 {
		t.Fatal("fixture has no cases")
	}
	return f
}

// The ledger's round ends are the web's roundTransitions on the shared fixture, break for break.
func TestLedgerRoundEndsMatchWebFixture(t *testing.T) {
	for _, c := range loadRoundTransitionsFixture(t).Cases {
		doc := c.Doc.ReplayDocument
		out := buildLedger(&doc, nil, 0)
		var ends []ledgerEvent
		for _, e := range out.Events {
			if e.Kind == "round" && e.Type == "end" {
				ends = append(ends, e)
			}
		}
		if len(ends) != len(c.Transitions) {
			t.Fatalf("%s: %d round ends, want %d: %+v", c.Name, len(ends), len(c.Transitions), ends)
		}
		for i, want := range c.Transitions {
			e := ends[i]
			if e.Frame != want.Frame || e.Ms != int64(want.Frame*doc.FrameIntervalMS) || e.Facts["round"] != want.EndedIndex || e.Facts["startFrame"] != want.Start {
				t.Errorf("%s: end %d = %+v, want frame %d round %d start %d", c.Name, i, e, want.Frame, want.EndedIndex, want.Start)
			}
		}
	}
}

// The match end is the web's replayWindow end frame; a doc with one round gives only it, and an
// untrusted clock gives neither kind.
func TestLedgerMatchEnd(t *testing.T) {
	f := loadRoundTransitionsFixture(t)
	roundEvents := func(doc replay.ReplayDocument, playable *float64) []ledgerEvent {
		var out []ledgerEvent
		for _, e := range buildLedgerWithHeader(&doc, nil, 6000, playable).Events {
			if e.Kind == "round" {
				out = append(out, e)
			}
		}
		return out
	}
	playable := 25.0
	// Two rounds (originMs 5000, t0 6000): one end at 120, the match at (6000 + 25000 - 5000) / 100.
	two := roundEvents(f.Cases[0].Doc.ReplayDocument, &playable)
	if len(two) != 2 || two[0].ID != "round/end/0" || two[0].Frame != 120 || two[1].ID != "round/match" || two[1].Type != "match" || two[1].Frame != 260 || two[1].Ms != 26000 {
		t.Fatalf("two rounds: %+v", two)
	}
	// One round: the match only.
	if one := roundEvents(f.Cases[2].Doc.ReplayDocument, &playable); len(one) != 1 || one[0].Type != "match" {
		t.Fatalf("one round: %+v", one)
	}
	// Untrusted clock (no origin): nothing.
	if none := roundEvents(f.Cases[3].Doc.ReplayDocument, &playable); len(none) != 0 {
		t.Fatalf("untrusted clock: %+v", none)
	}
	// No playable duration: round ends only, no match end.
	if noEnd := roundEvents(f.Cases[0].Doc.ReplayDocument, nil); len(noEnd) != 1 || noEnd[0].Type != "end" {
		t.Fatalf("no playable duration: %+v", noEnd)
	}
	// A declared end past the film is capped at its last frame (399).
	long := 9999.0
	if capped := roundEvents(f.Cases[0].Doc.ReplayDocument, &long); len(capped) != 2 || capped[1].Frame != 399 {
		t.Fatalf("capped: %+v", capped)
	}
}
