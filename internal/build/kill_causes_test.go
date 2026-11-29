// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"encoding/json"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

func causeKill(timeMS int, killer, victim string, category decfilm.Category) decfilm.Kill {
	k := decfilm.Kill{TimeMS: timeMS, Feed: decfilm.FeedTruth{Killer: killer}, Victim: victim}
	k.Source.Class = "weapon"
	k.Source.Category = category
	return k
}

// TestKillCausesOf — one cause per kill whose killer is resolved and has a published track:
// the feed's clock, both xuids (the victim absent when the feed does not name one), the
// source class and the damage modifier under its engine name.
func TestKillCausesOf(t *testing.T) {
	res := &decfilm.Result{BijectionDetermined: true, Kills: []decfilm.Kill{
		causeKill(30000, "Alpha", "Bravo", decfilm.CategoryHeadshot),
		causeKill(31000, "Alpha", "", decfilm.CategoryNone),
		causeKill(32000, "Ghost", "Bravo", decfilm.CategoryNone), // killer not in the death feed
		causeKill(33000, "Bravo", "Alpha", decfilm.CategoryNone), // killer has no published track
	}}
	deaths := []types.Death{{XUID: 1, Gamertag: "Alpha"}, {XUID: 2, Gamertag: "Bravo"}}
	tracks := []replay.Track{{Slot: 600, XUID: "1"}, {Slot: 601}}
	got := killCausesOf(res, deaths, tracks)
	want := []KillCause{
		{FeedMs: 30000, Killer: "1", Victim: "2", Class: "weapon", Category: "Headshot"},
		{FeedMs: 31000, Killer: "1", Class: "weapon"},
	}
	if len(got) != len(want) {
		t.Fatalf("causes = %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("cause %d = %+v, want %+v", i, got[i], want[i])
		}
	}
}

// TestKillCausesOfWithoutPublishableDecode — no killsource decode, or the line-by-line gate
// closed: the document publishes the silence.
func TestKillCausesOfWithoutPublishableDecode(t *testing.T) {
	if got := killCausesOf(nil, nil, nil); got != nil {
		t.Fatalf("nil pass: %+v", got)
	}
	res := &decfilm.Result{Kills: []decfilm.Kill{causeKill(1, "Alpha", "", decfilm.CategoryNone)}}
	deaths := []types.Death{{XUID: 1, Gamertag: "Alpha"}}
	if got := killCausesOf(res, deaths, []replay.Track{{XUID: "1"}}); got != nil {
		t.Fatalf("gate closed: %+v", got)
	}
}

// TestDocumentMarshalsFlat — the application's key sits at the root next to the decoder's,
// and survives a read back into the same type (the enrichment passes rely on it).
func TestDocumentMarshalsFlat(t *testing.T) {
	doc := Document{
		ReplayDocument: replay.ReplayDocument{MatchID: "m", SchemaVersion: replay.SchemaVersion},
		KillCauses:     []KillCause{{FeedMs: 5, Killer: "1", Class: "melee", Category: "SilentMelee"}},
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(raw, &keys); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"matchId", "schemaVersion", "killCauses"} {
		if _, ok := keys[k]; !ok {
			t.Errorf("root key %q missing from %s", k, raw)
		}
	}
	var back Document
	if err := json.Unmarshal(raw, &back); err != nil {
		t.Fatal(err)
	}
	if back.MatchID != "m" || len(back.KillCauses) != 1 || back.KillCauses[0].Category != "SilentMelee" {
		t.Fatalf("read back: %+v", back)
	}
}

// TestKillCausesOfDocumentMatchesTheBuild — the causes resolved through the published document
// (roster names and tracks) are the causes the build resolves through the film's death feed:
// the same values, in the same order, with the same JSON.
func TestKillCausesOfDocumentMatchesTheBuild(t *testing.T) {
	res := &decfilm.Result{BijectionDetermined: true, Kills: []decfilm.Kill{
		causeKill(30000, "Alpha", "Bravo", decfilm.CategoryHeadshot),
		causeKill(31000, "Alpha", "", decfilm.CategoryNone),
		causeKill(32000, "Ghost", "Bravo", decfilm.CategoryNone),        // killer not named by the film
		causeKill(33000, "Bravo", "Alpha", decfilm.CategorySilentMelee), // killer has no published track
		causeKill(34000, "Twin", "Alpha", decfilm.CategoryNone),         // a name two xuids share: unresolved
	}}
	deaths := []types.Death{
		{XUID: 1, Gamertag: "Alpha"}, {XUID: 2, Gamertag: "Bravo"},
		{XUID: 3, Gamertag: "Twin"}, {XUID: 4, Gamertag: "Twin"},
	}
	tracks := []replay.Track{{Slot: 600, XUID: "1"}, {Slot: 601}, {Slot: 602, XUID: "3"}}
	doc := replay.ReplayDocument{
		Tracks: tracks,
		Roster: []replay.RosterEntry{
			{XUID: "1", Name: "Alpha"}, {XUID: "2", Name: "Bravo"},
			{XUID: "3", Name: "Twin"}, {XUID: "4", Name: "Twin"},
			{Name: "Alpha [bot]", Bot: true}, // a bot has no xuid and never enters the index
		},
	}
	want := killCausesOf(res, deaths, tracks)
	got := KillCausesOfDocument(res, doc)
	if len(want) == 0 {
		t.Fatal("the reference resolved no cause: the fixture proves nothing")
	}
	wantJSON, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	gotJSON, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if string(gotJSON) != string(wantJSON) {
		t.Fatalf("causes from the document = %s, from the build = %s", gotJSON, wantJSON)
	}
	// The key joins the document flat, as Document marshals it.
	full, err := json.Marshal(Document{ReplayDocument: doc, KillCauses: got})
	if err != nil {
		t.Fatal(err)
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(full, &keys); err != nil {
		t.Fatal(err)
	}
	if string(keys["killCauses"]) != string(wantJSON) {
		t.Fatalf("killCauses key = %s, want %s", keys["killCauses"], wantJSON)
	}
}

// TestKillCausesOfDocumentWithoutPublishableDecode — no killsource decode, or the gate closed:
// the key stays absent, as in the build.
func TestKillCausesOfDocumentWithoutPublishableDecode(t *testing.T) {
	doc := replay.ReplayDocument{Tracks: []replay.Track{{XUID: "1"}}, Roster: []replay.RosterEntry{{XUID: "1", Name: "Alpha"}}}
	if got := KillCausesOfDocument(nil, doc); got != nil {
		t.Fatalf("nil pass: %+v", got)
	}
	res := &decfilm.Result{Kills: []decfilm.Kill{causeKill(1, "Alpha", "", decfilm.CategoryNone)}}
	if got := KillCausesOfDocument(res, doc); got != nil {
		t.Fatalf("gate closed: %+v", got)
	}
}
