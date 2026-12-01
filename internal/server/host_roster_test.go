// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"

	"github.com/llampwall/infinite-theater-3d/internal/armor"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// rosterStatsPayload is a full match payload with two humans and a bot (every id is a made-up
// value), on two teams, with a match duration.
const rosterStatsPayload = `{"MatchInfo":{"Duration":"PT10M30.5S","MapVariant":{"AssetId":"map","VersionId":"ver"},"UgcGameVariant":{"PublicName":"Slayer"}},` +
	`"Players":[` +
	`{"PlayerId":"xuid(1111)","Gamertag":"Alpha","LastTeamId":0,"PlayerTeamStats":[{"TeamId":0,"Stats":{"CoreStats":{"Kills":5,"Deaths":2,"Assists":1}}}]},` +
	`{"PlayerId":"xuid(2222)","Gamertag":"Bravo","LastTeamId":1,"PlayerTeamStats":[{"TeamId":1,"Stats":{"CoreStats":{"Kills":3,"Deaths":4,"Assists":0}}}]},` +
	`{"PlayerId":"bid(7.0)","Gamertag":"Charlie [bot]","LastTeamId":1,"PlayerTeamStats":[{"TeamId":1,"Stats":{"CoreStats":{"Kills":1,"Deaths":6,"Assists":0}}}]}]}`

// rosterSource is a match-data source whose match has three players.
type rosterSource struct{ *fourMethodSource }

func (rosterSource) Stats(context.Context, string) ([]byte, error) {
	return []byte(rosterStatsPayload), nil
}

func wantRoster() []store.Player {
	return []store.Player{
		{Name: "Alpha", XUID: "1111", TeamID: 0},
		{Name: "Bravo", XUID: "2222", TeamID: 1},
		// The stats ids come from matchFacts, which keeps what the "xuid(...)" wrapper does not
		// cover (a bot's bid) as it reads it.
		{Name: "Charlie [bot]", XUID: "bid(7.0", TeamID: 1, IsBot: true},
	}
}

func getSpartans(t *testing.T, root *store.Root, id string) armor.Spartans {
	t.Helper()
	rec := get(t, newTestHandlers(root, nil), "/api/matches/"+id+"/spartans", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	var got armor.Spartans
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	return got
}

// TestHostRegisterFillsTheRoster: a registered match's summary carries the players and the
// duration the match stats give, and the armor route serves them (the bot with its reason).
func TestHostRegisterFillsTheRoster(t *testing.T) {
	chunk0, err := decfilm.ReadFilmChunk(decoderMinifilm(t), 0)
	if err != nil {
		t.Fatal(err)
	}
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	x := &Host{h: serverHandlers{root: root}, source: rosterSource{&fourMethodSource{}}}
	if err := x.Register(context.Background(), HostMatch{ID: "abc", Chunk0: chunk0}); err != nil {
		t.Fatal(err)
	}
	meta, err := root.MatchMeta("abc")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(meta.Players, wantRoster()) {
		t.Fatalf("stored players = %+v, want %+v", meta.Players, wantRoster())
	}
	if meta.DurationMS != 630500 {
		t.Fatalf("stored duration = %d ms, want 630500", meta.DurationMS)
	}
	// The registration cached the theme the customization names; give it the regions the manifest reads.
	theme := filepath.Join(root.Dir(), "gamecms", "infinite", "customization", "armor", "cores", "core", "theme.json")
	if err := root.WriteFile(theme, []byte(`{"CommonData":{"Id":"theme","Type":"ArmorTheme"},"TagId":1234,"CoreRegionData":{"BaseRegionData":[{"RegionId":{"m_identifier":1},"PermutationId":{"m_identifier":2}}]}}`)); err != nil {
		t.Fatal(err)
	}
	got := getSpartans(t, root, "abc")
	if len(got.Players) != 3 {
		t.Fatalf("spartans: %+v", got)
	}
	if got.Players[0].Status != armor.StatusArmor || got.Players[1].Status != armor.StatusArmor {
		t.Errorf("humans: %+v %+v, want their armor", got.Players[0], got.Players[1])
	}
	if bot := got.Players[2]; bot.Status != armor.StatusDefault || bot.Reason != armor.ReasonBot {
		t.Errorf("bot: %+v, want the default armor with the bot reason", bot)
	}
}

// legacyRosterStore is a store holding a summary written before the roster was filled
// (players null, no duration) next to the match's stats.
func legacyRosterStore(t *testing.T) *store.Root {
	t.Helper()
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := root.SaveMatchMeta("abc", store.Match{MatchID: "abc", MapName: "map", MapModule: "m", ImportedAt: "2026-01-01T00:00:00Z"}); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root.MatchesDir(), "abc")
	stats := `{"gameVariantName":"Slayer","players":[` +
		`{"name":"Alpha","xuid":"1111","teamId":0,"kills":5,"deaths":2,"assists":1},` +
		`{"name":"Charlie [bot]","xuid":"bid(7.0","teamId":1,"kills":1,"deaths":6,"assists":0}]}`
	for name, body := range map[string]string{"stats.json": stats, "stats-full.json": rosterStatsPayload} {
		if err := root.WriteFile(filepath.Join(dir, name), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

// TestSpartansCompleteALegacySummary: a summary saved with players null and a stats.json beside
// it serves its players, without the summary being rewritten.
func TestSpartansCompleteALegacySummary(t *testing.T) {
	root := legacyRosterStore(t)
	path, _ := root.MatchMetaPath("abc")
	before := readFile(t, path)
	got := getSpartans(t, root, "abc")
	if len(got.Players) != 2 || got.Players[0].XUID != "1111" || got.Players[1].Reason != armor.ReasonBot {
		t.Fatalf("spartans: %+v, want Alpha and the bot", got.Players)
	}
	if after := readFile(t, path); after != before {
		t.Fatalf("the summary was rewritten by a read:\n%s\n---\n%s", before, after)
	}
}

// TestMatchSummaryCompletesTheListAndTheContext: the list and the context route read the
// completed summary, so the players and the length of a legacy match are there too.
func TestMatchSummaryCompletesTheListAndTheContext(t *testing.T) {
	root := legacyRosterStore(t)
	ms, err := listSummaries(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(ms) != 1 || len(ms[0].Players) != 2 || ms[0].DurationMS != 630500 {
		t.Fatalf("listed summaries: %+v", ms)
	}
	if m, err := matchSummary(root, "abc"); err != nil || len(m.Players) != 2 || !m.Players[1].IsBot {
		t.Fatalf("summary: %+v, %v", m, err)
	}
	// A summary that already has players is left as it is.
	if err := root.SaveMatchMeta("abc", store.Match{MatchID: "abc", DurationMS: 5, Players: []store.Player{{Name: "Zed", XUID: "9"}}}); err != nil {
		t.Fatal(err)
	}
	if m, _ := matchSummary(root, "abc"); len(m.Players) != 1 || m.Players[0].Name != "Zed" || m.DurationMS != 5 {
		t.Fatalf("a filled summary was changed: %+v", m)
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}
