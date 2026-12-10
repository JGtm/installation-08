// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"os"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/replay"
)

// zoomRuleFixture is testdata/zoom_rule.json, the fixture the web's scopeLogic.test.ts reads too.
type zoomRuleFixture struct {
	FrameIntervalMs int `json:"frameIntervalMs"`
	Lives           []struct {
		Start   int            `json:"start"`
		End     int            `json:"end"`
		Points  []replay.Point `json:"points"`
		Changes []struct {
			T    float64 `json:"t"`
			From int     `json:"from"`
			To   int     `json:"to"`
		} `json:"changes"`
	} `json:"lives"`
}

func loadZoomRuleFixture(t *testing.T) zoomRuleFixture {
	t.Helper()
	raw, err := os.ReadFile("testdata/zoom_rule.json")
	if err != nil {
		t.Fatal(err)
	}
	var f zoomRuleFixture
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	return f
}

// The Go level rule gives the web's scopeLevelChanges on the shared fixture, change for change.
func TestZoomLevelChangesMatchWebFixture(t *testing.T) {
	f := loadZoomRuleFixture(t)
	hold := zoomHoldFrames(f.FrameIntervalMs)
	for i, life := range f.Lives {
		got := zoomLevelChanges(life.Points, life.Start, life.End, hold)
		if len(got) != len(life.Changes) {
			t.Fatalf("life %d: %d changes, want %d: %+v", i, len(got), len(life.Changes), got)
		}
		for j, c := range life.Changes {
			if got[j].T != c.T || got[j].From != c.From || got[j].To != c.To {
				t.Fatalf("life %d change %d = %+v, want %+v", i, j, got[j], c)
			}
		}
	}
}

// TestLedgerZoomsOfDocument lists the zoom spans of a replay document saved from the running app's
// `/api/matches/<id>/replay` (path in IT3D_LEDGER_DOC), without a server of this build: what
// `kind=zoom` will answer once the build serves it. Skipped without the variable.
func TestLedgerZoomsOfDocument(t *testing.T) {
	path := os.Getenv("IT3D_LEDGER_DOC")
	if path == "" {
		t.Skip("IT3D_LEDGER_DOC not set")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) < 2 || raw[0] != 0x1f || raw[1] != 0x8b {
		var gz bytes.Buffer
		w := gzip.NewWriter(&gz)
		w.Write(raw)
		w.Close()
		raw = gz.Bytes()
	}
	doc, err := decodeReplayDocument(raw)
	if err != nil {
		t.Fatal(err)
	}
	out := buildLedger(doc, nil, 0)
	out.window(nil, nil)
	out.filter(ledgerFilter{kinds: []string{"zoom"}})
	for _, e := range out.Events {
		who := ""
		if e.Actor != nil {
			who = e.Actor.Gamertag
		}
		t.Logf("%s %s %s ms=%d end=%v level=%v from=%v", e.ID, e.Type, who, e.Ms, e.Facts["endMs"], e.Facts["level"], e.Facts["weaponFrom"])
	}
	t.Logf("types %v notes %v", out.Types, out.Notes)
}

// The ledger cuts the fixture's lives into scoped spans, names their weapon by the life's shots and
// leaves a span no shot names without a type.
func TestLedgerZoomSpans(t *testing.T) {
	f := loadZoomRuleFixture(t)
	a, b, c := f.Lives[0], f.Lives[1], f.Lives[2]
	one := 1
	doc := &replay.ReplayDocument{
		MatchID: "05dfe4e9-8a5f-4175-b6f8-457db9b2c630", FrameIntervalMS: f.FrameIntervalMs,
		Tracks: []replay.Track{
			{Slot: 7, XUID: "1", StartFrame: a.Start, EndFrame: a.End, Points: a.Points},
			{Slot: 7, XUID: "1", StartFrame: b.Start, EndFrame: b.End, Points: b.Points},
			{Slot: 8, XUID: "2", StartFrame: c.Start, EndFrame: c.End, Points: c.Points},
		},
		Roster: []replay.RosterEntry{{XUID: "1", Name: "P1"}, {XUID: "2", Name: "P2"}},
		Shots: []replay.Shot{
			{T: 120, Slot: 7, Weapon: "0x1111111100000000"}, // inside span 1
			{T: 400, Slot: 7, Weapon: "0x2222222200000000"}, // after span 2, no hand event between
			{T: 640, Slot: 7, Weapon: "0x1111111100000000"}, // inside span 3
		},
		// A selector flip between the shot at 120 and span 2: that shot no longer names span 2.
		DrawnWeapons: []replay.DrawnWeapon{{T: 170, Slot: 7, D: &one}},
		WeaponLabels: map[string]replay.WeaponLabel{
			"0x1111111100000000": {Key: "hinf_vk78_commando"},
			"0x2222222200000000": {Key: "hinf_skewer"},
		},
	}
	out := buildLedger(doc, nil, 0)
	out.window(nil, nil)
	out.filter(ledgerFilter{kinds: []string{"zoom"}})
	type want struct {
		ms, endMs int64
		level     int
		typ, from string
	}
	wants := []want{
		{110 * 33, 150 * 33, 2, "hinf_vk78_commando", "shotsInSpan"},
		{200 * 33, 11963, 1, "hinf_skewer", "shotAfter"}, // 362.515 frames x 33 = 11963 ms
		{520 * 33, 650 * 33, 2, "hinf_vk78_commando", "shotsInSpan"},
		{1000 * 33, 1100 * 33, 1, "", ""}, // a life with no shot of its own: no type
		{1899 * 33, 1950 * 33, 1, "", ""}, // two 0 -> 1 changes under a frame apart: one span
	}
	if len(out.Events) != len(wants) {
		t.Fatalf("%d zoom events, want %d: %+v", len(out.Events), len(wants), out.Events)
	}
	for i, w := range wants {
		e := out.Events[i]
		if e.Ms != w.ms || e.Facts["endMs"] != w.endMs || e.Facts["level"] != w.level || e.Type != w.typ {
			t.Fatalf("zoom %d = ms %d end %v level %v type %q, want %+v", i, e.Ms, e.Facts["endMs"], e.Facts["level"], e.Type, w)
		}
		if got, _ := e.Facts["weaponFrom"].(string); got != w.from {
			t.Fatalf("zoom %d weaponFrom %q, want %q", i, got, w.from)
		}
		if e.Actor == nil || e.Actor.Gamertag == "" || e.Pos == nil {
			t.Fatalf("zoom %d actor %+v pos %+v", i, e.Actor, e.Pos)
		}
	}
	if out.Events[2].Facts["toLifeEnd"] != true || out.Events[3].Facts["fromLifeStart"] != true {
		t.Fatalf("life bounds: %+v / %+v", out.Events[2].Facts, out.Events[3].Facts)
	}
}
