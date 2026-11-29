// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package theater_test

import (
	"encoding/json"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"

	"github.com/llampwall/infinite-theater-3d/theater"
)

func kill(timeMS int, killer, victim string, category decfilm.Category) decfilm.Kill {
	k := decfilm.Kill{TimeMS: timeMS, Feed: decfilm.FeedTruth{Killer: killer}, Victim: victim}
	k.Source.Class = "weapon"
	k.Source.Category = category
	return k
}

// TestKillCauses: the causes come out of a decode and a document, with the JSON shape of the
// key the standalone app stores (feedMs, killer, victim when named, class, category when not
// None), and none when the decode publishes no line-by-line reading.
func TestKillCauses(t *testing.T) {
	res := &decfilm.Result{BijectionDetermined: true, Kills: []decfilm.Kill{
		kill(30000, "Alpha", "Bravo", decfilm.CategoryHeadshot),
		kill(31000, "Alpha", "", decfilm.CategoryNone),
		kill(32000, "Ghost", "Bravo", decfilm.CategoryNone),
	}}
	doc := replay.ReplayDocument{
		Tracks: []replay.Track{{Slot: 600, XUID: "1"}},
		Roster: []replay.RosterEntry{{XUID: "1", Name: "Alpha"}, {XUID: "2", Name: "Bravo"}},
	}
	raw, err := json.Marshal(theater.KillCauses(res, doc))
	if err != nil {
		t.Fatal(err)
	}
	want := `[{"feedMs":30000,"killer":"1","victim":"2","class":"weapon","category":"Headshot"},` +
		`{"feedMs":31000,"killer":"1","class":"weapon"}]`
	if string(raw) != want {
		t.Fatalf("killCauses = %s, want %s", raw, want)
	}
	if got := theater.KillCauses(nil, doc); got != nil {
		t.Fatalf("nil decode: %+v", got)
	}
	if got := theater.KillCauses(&decfilm.Result{Kills: res.Kills}, doc); got != nil {
		t.Fatalf("a decode that does not publish line by line: %+v", got)
	}
}
