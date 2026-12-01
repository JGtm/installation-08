// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// match_summary.go — the match summary completed from the match's stored stats.
//
// A decode fills the summary's players from the film's roster (rosterOf) and its length from the
// film. A match a host registers is not decoded, so its summary is written from the film's
// first chunk alone; the players and the length then come from the stats the registration just
// stored. A summary saved that way before this existed has no players: every reader of the
// summary goes through matchSummary or listSummaries, which complete it from the stats on read.
package server

import (
	"encoding/json"
	"log/slog"
	"os"
	"strings"

	"github.com/JGtm/halo-infinite-film-decoder/replay"

	"github.com/llampwall/infinite-theater-3d/internal/build"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// botIDPrefix opens the id the Halo API gives a bot ("bid(7.0)"); a human's is "xuid(N)".
const botIDPrefix = "bid("

// rosterOfStats is the match summary's players when only the match stats are known: the stats'
// scoreboard rows (name, id, team), put through rosterOf, so names and teams follow the same
// rules as a decode's roster. A row whose id is a bot's is flagged a bot. Nil when the stats
// are absent, unreadable or name no player.
func rosterOfStats(statsPath string) []store.Player {
	if statsPath == "" {
		return nil
	}
	raw, err := os.ReadFile(statsPath) //nolint:gosec // store path
	if err != nil {
		return nil
	}
	var stats build.Stats
	if err := json.Unmarshal(raw, &stats); err != nil {
		slog.Warn("roster: unreadable stats", "path", statsPath, "err", err)
		return nil
	}
	entries := make([]replay.RosterEntry, 0, len(stats.Players))
	for _, p := range stats.Players {
		team := p.TeamID
		entries = append(entries, replay.RosterEntry{
			XUID: p.XUID,
			Name: p.Name,
			Team: &team,
			Bot:  strings.HasPrefix(p.XUID, botIDPrefix),
		})
	}
	return rosterOf(replay.ReplayDocument{Roster: entries}, statsPath)
}

// durationOfStatsMS is the match length in milliseconds the full match payload gives
// (MatchInfo.Duration, else PlayableDuration, the same preference as the context header); 0 when
// the payload is absent or names none.
func durationOfStatsMS(fullStatsPath string) int {
	raw, err := os.ReadFile(fullStatsPath) //nolint:gosec // store path
	if err != nil {
		return 0
	}
	var p struct {
		Info struct {
			Duration         string `json:"Duration"`
			PlayableDuration string `json:"PlayableDuration"`
		} `json:"MatchInfo"`
	}
	if json.Unmarshal(raw, &p) != nil {
		return 0
	}
	for _, d := range []string{p.Info.Duration, p.Info.PlayableDuration} {
		if seconds, ok := contextDuration(d); ok && seconds > 0 {
			return int(seconds * 1000)
		}
	}
	return 0
}

// completeSummary fills what a summary lacks from the match's stored stats: its players when it
// has none, its length when it is zero. A summary that has them is returned as it is. It writes
// nothing: the completion is rebuilt from the stats at each read.
func completeSummary(root *store.Root, m store.Match) store.Match {
	if len(m.Players) == 0 {
		if players := rosterOfStats(optionalPath(root.MatchStatsPath(m.MatchID))); len(players) > 0 {
			m.Players = players
		}
	}
	if m.DurationMS == 0 && store.MatchIDValid(m.MatchID) {
		m.DurationMS = durationOfStatsMS(variantPath(root, m.MatchID, "stats-full.json"))
	}
	return m
}

// matchSummary reads the match's summary, completed from its stats (completeSummary).
func matchSummary(root *store.Root, id string) (store.Match, error) {
	m, err := root.MatchMeta(id)
	if err != nil {
		return m, err
	}
	return completeSummary(root, m), nil
}

// listSummaries lists the match summaries, each completed from its stats (completeSummary).
func listSummaries(root *store.Root) ([]store.Match, error) {
	ms, err := root.ListMatches()
	for i := range ms {
		ms[i] = completeSummary(root, ms[i])
	}
	return ms, err
}
