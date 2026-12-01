// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/llampwall/infinite-theater-3d/internal/build"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

type contextJSON map[string]any

type contextDocument struct {
	T0FilmMS   *int64 `json:"t0FilmMs"`
	KillCauses []struct {
		FeedMS   int    `json:"feedMs"`
		Killer   string `json:"killer"`
		Victim   string `json:"victim"`
		Category string `json:"category"`
	} `json:"killCauses"`
}

func (h serverHandlers) handleContext(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !store.MatchIDValid(id) {
		writeJSON(w, http.StatusBadRequest, contextJSON{"error": "invalid match id"})
		return
	}
	result, err := buildContext(h.root, id, r.URL.Query().Get("xuid"))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, contextJSON{"error": "match_not_found", "id": id})
		} else {
			slog.Error("build match context", "id", id, "err", err)
			writeJSON(w, http.StatusInternalServerError, contextJSON{"error": "context unavailable"})
		}
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func buildContext(root *store.Root, id, xuid string) (contextJSON, error) {
	meta, err := matchSummary(root, id)
	if err != nil {
		return nil, err
	}
	var stats build.Stats
	raw, err := os.ReadFile(variantPath(root, id, "stats.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err == nil {
		if err = json.Unmarshal(raw, &stats); err != nil {
			return nil, err
		}
	}
	full, err := os.ReadFile(variantPath(root, id, "stats-full.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	var payload map[string]any
	var playlistName string
	if err == nil {
		if err = json.Unmarshal(full, &payload); err != nil {
			return nil, err
		}
		facts, _, _, name, e := matchFacts(full)
		if e != nil {
			return nil, e
		}
		if facts.GameVariantName == "" {
			facts.GameVariantName = stats.GameVariantName
		}
		stats = facts
		playlistName = name
	}
	rows := contextRows(meta, stats, payload, xuid)
	header := contextHeader(meta, stats, payload, xuid)
	_, err = os.Stat(variantPath(root, id, "replay.json.gz"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	header["replay_available"] = err == nil
	t0 := contextT0(payload)
	if filmT0, ok := contextFilmT0(root, id); ok {
		t0 = filmT0
	}
	if t0 > 0 {
		header["t0_ms"] = t0
	}
	contextTiming(header, payload, t0)
	contextOutcome(header, payload, xuid)
	events, err := contextEvents(root, id, rows, t0)
	if err != nil {
		return nil, err
	}
	contextScoreTimelineKind(header, stats.GameVariantName, playlistName)
	contextCached(root, id, header, rows, events)
	result := contextJSON{"header": header, "scoreboard": rows, "highlight_events": events, "media": contextJSON{"media_items": []any{}}, "source_unavailable": false}
	if seconds, ok := contextRegulationSeconds(stats.GameVariantName); ok {
		result["regulation_seconds"] = seconds
	}
	return result, nil
}

// contextScoreTimelineTokens is the [score_timeline] table of LevelUp's regulation.toml as
// whole-word tokens (the longest token wins; the raw pair name is stripped of its map
// suffix before matching, nothing else). "hidden" = the frag score is already read above,
// "events" = the points are few and the instants carry the information.
var contextScoreTimelineTokens = map[string]string{
	"slayer": "hidden", "team snipers": "hidden",
	"ctf": "events", "neutral flag": "events", "king of the hill": "events",
	"koth": "events", "assault": "events", "neutral bomb": "events", "one bomb": "events",
}

// contextScoreTimelineToken mirrors the table on a RAW pair name (the API mode name, only
// the map suffix removed): whole words, the longest token wins, nothing else is
// normalized. It returns the kind ("hidden" or "events"), or "" for the client default
// ("curve", which LevelUp emits by absence).
func contextScoreTimelineToken(label string) any {
	// The token separator of the raw pair name is the playlist colon ("Ranked:King of the
	// Hill"); it is not a word, so it comes out before the words are counted.
	low := strings.ToLower(strings.ReplaceAll(label, ":", " "))
	words := map[string]bool{}
	for _, w := range strings.Fields(low) {
		words[w] = true
	}
	best := ""
	for token := range contextScoreTimelineTokens {
		if strings.Contains(token, " ") {
			continue // multi-word tokens are matched below, word by word
		}
		if words[token] && len(token) > len(best) {
			best = token
		}
	}
	for _, token := range []string{"team snipers", "king of the hill", "neutral flag", "neutral bomb", "one bomb"} {
		if len(token) > len(best) && contextLabelHasPhrase(low, token) {
			best = token
		}
	}
	if best == "" {
		return nil
	}
	return contextScoreTimelineTokens[best]
}

// contextScoreTimelineKind stamps the header field from the variant, falling back to the
// playlist name (a match whose variant is unreadable still carries the mode in its
// playlist). An empty token keeps the field absent: the client default.
func contextScoreTimelineKind(header contextJSON, variant, playlistName string) {
	label := contextStripMapSuffix(variant)
	if label == "" {
		label = contextStripMapSuffix(playlistName)
	}
	if kind := contextScoreTimelineToken(label); kind != nil {
		header["score_timeline_kind"] = kind
	}
}

// contextStripMapSuffix mirrors LevelUp's modelabel.StripMapSuffix: it removes the map
// suffix (" on <map>" / " sur <carte>", FR and EN) of a mode label and nothing else.
func contextStripMapSuffix(label string) string {
	return strings.TrimSpace(contextMapSuffix.ReplaceAllString(strings.TrimSpace(label), ""))
}

// contextLabelHasPhrase says whether every word of the phrase occurs in the label in order
// and adjacency ("king of the hill" in "ranked:king of the hill on bazaar").
func contextLabelHasPhrase(low, phrase string) bool {
	words := strings.Fields(low)
	p := strings.Fields(phrase)
	for i := 0; i+len(p) <= len(words); i++ {
		matched := true
		for j, w := range p {
			if words[i+j] != w {
				matched = false
				break
			}
		}
		if matched {
			return true
		}
	}
	return false
}

// contextRegulationSeconds mirrors LevelUp's regulation.toml [regulation_seconds]: the
// variants that measure 720s (the ranked 7v7 variants are not declared in the table and
// carry no regulation reading). ok=false means absent: the field stays out of the header.
func contextRegulationSeconds(variant string) (int, bool) {
	switch variant {
	case "CTF:Arena", "CTF:Arena Neutral Flag", "Team Slayer:Arena", "Slayer:Arena", "Slayer:Arena Super Fiesta", "Slayer:Arena Tactical", "Strongholds:Arena", "Arena:Slayer", "Arena:Team Slayer", "Ranked:Slayer":
		return 720, true
	}
	return 0, false
}

func contextRows(meta store.Match, stats build.Stats, payload map[string]any, xuid string) []contextJSON {
	players := stats.Players
	if len(players) == 0 {
		for _, p := range meta.Players {
			players = append(players, build.StatsPlayer{Name: p.Name, XUID: p.XUID, TeamID: p.TeamID})
		}
	}
	rows := make([]contextJSON, 0, len(players))
	for _, p := range players {
		row := contextJSON{"xuid": p.XUID, "gamertag": p.Name, "team_side": fmt.Sprintf("t%d", p.TeamID), "is_me": xuid != "" && xuid == p.XUID}
		for _, roster := range meta.Players {
			if roster.XUID == p.XUID {
				if row["gamertag"] == "" {
					row["gamertag"] = roster.Name
				}
				if roster.IsBot {
					row["is_bot"] = true
				}
				break
			}
		}
		if len(stats.Players) > 0 {
			row["kills"], row["deaths"], row["assists"] = p.Kills, p.Deaths, p.Assists
		}
		fillFullRow(row, payload, p.XUID)
		rows = append(rows, row)
	}
	return rows
}

func object(v any) map[string]any { m, _ := v.(map[string]any); return m }
func array(v any) []any           { a, _ := v.([]any); return a }
func textValue(v any) string      { s, _ := v.(string); return s }
func fillFullRow(row contextJSON, payload map[string]any, xuid string) {
	for _, value := range array(payload["Players"]) {
		p := object(value)
		if strings.TrimSuffix(strings.TrimPrefix(textValue(p["PlayerId"]), "xuid("), ")") != xuid {
			continue
		}
		if v, ok := p["Rank"]; ok {
			row["rank"] = v
		}
		if code, ok := p["Outcome"].(float64); ok {
			if outcome := map[int]string{1: "tie", 2: "win", 3: "loss", 4: "dnf"}[int(code)]; outcome != "" {
				row["outcome"] = outcome
			}
		}
		participation := object(p["ParticipationInfo"])
		for source, dest := range map[string]string{"JoinedInProgress": "joined_in_progress", "LeftInProgress": "left_in_progress", "FirstJoinedTime": "first_joined_time", "LastLeaveTime": "last_leave_time"} {
			if v, ok := participation[source]; ok && v != nil {
				if source == "FirstJoinedTime" || source == "LastLeaveTime" {
					if t, err := time.Parse(time.RFC3339Nano, textValue(v)); err == nil {
						v = t.UTC().Format(time.RFC3339)
					}
				}
				row[dest] = v
			}
		}
		for _, team := range array(p["PlayerTeamStats"]) {
			bundle := object(object(team)["Stats"])
			core := object(bundle["CoreStats"])
			if core == nil {
				continue
			}
			fillContextObjective(row, bundle)
			fillContextMedals(row, core)
			if seconds, ok := contextDuration(textValue(core["AverageLifeDuration"])); ok {
				row["avg_life_seconds"] = int64(seconds)
			}
			for source, dest := range map[string]string{"PersonalScore": "score", "KDA": "kda", "Accuracy": "accuracy", "DamageDealt": "damage_dealt", "DamageTaken": "damage_taken", "ShotsFired": "shots_fired", "ShotsHit": "shots_hit", "HeadshotKills": "headshot_kills", "MaxKillingSpree": "max_killing_spree", "GrenadeKills": "grenade_kills", "MeleeKills": "melee_kills", "PowerWeaponKills": "power_weapon_kills"} {
				if v, ok := core[source]; ok && v != nil {
					row[dest] = v
				}
			}
			break
		}
		break
	}
}

func contextHeader(meta store.Match, stats build.Stats, payload map[string]any, xuid string) contextJSON {
	h := contextJSON{"match_id": meta.MatchID, "start_time_label": "", "outcome_color": "#94a3b8", "had_bot_teammate": false, "map_ui": meta.MapName, "mode_ui": stats.GameVariantName, "playlist_label": "", "is_ranked": false, "replay_available": true}
	mode, category := contextMode(stats.GameVariantName)
	if mode != "" {
		h["mode_ui"], h["mode_category"] = mode, category
	}
	if meta.MapAssetID != "" {
		h["map_id"] = meta.MapAssetID
		// LevelUp apps/go-api/internal/games/halo_infinite/adapter_asset_urls.go.
		h["waypoint_url"] = "https://www.halowaypoint.com/halo-infinite/matches/" + meta.MatchID
	}
	// LevelUp reads the ranked signal from the pair name; the standalone keeps its own
	// fallback (the skill file) in contextCached, which also covers matches whose pair
	// name is unreadable.
	if category == "Ranked" {
		h["is_ranked"] = true
	}
	contextScore(h, stats, payload, xuid)
	info := object(payload["MatchInfo"])
	if start := textValue(info["StartTime"]); start != "" {
		h["start_time"] = start
		if t, err := time.Parse(time.RFC3339Nano, start); err == nil {
			h["start_time_label"] = t.Local().Format("02 Jan 2006, 15:04")
		}
	}
	if name := textValue(object(info["Playlist"])["PublicName"]); name != "" {
		h["playlist_label"] = contextPlaylistLabel(name)
	}
	return h
}

// contextOutcome reads the header outcome for the viewing player (xuid) from the raw API
// payload. xuid empty means "any participant", so a plain viewer without an account still
// gets a result (the document names the teams, the API names the outcome); a given xuid
// narrows to that player's own line. The default header keeps the neutral color the
// builder set (no outcome read = no claim).
func contextOutcome(h contextJSON, payload map[string]any, xuid string) {
	for _, value := range array(payload["Players"]) {
		p := object(value)
		if xuid != "" && textValue(p["PlayerId"]) != "xuid("+xuid+")" {
			continue
		}
		code, _ := p["Outcome"].(float64)
		switch int(code) {
		case 1:
			h["outcome_code"], h["outcome"], h["outcome_color"], h["outcome_color_token"] = 1, "tie", "#8b5cf6", "outcome-draw"
		case 2:
			h["outcome_code"], h["outcome"], h["outcome_color"], h["outcome_color_token"] = 2, "win", "#22c55e", "outcome-win"
		case 3:
			h["outcome_code"], h["outcome"], h["outcome_color"], h["outcome_color_token"] = 3, "loss", "#ef4444", "outcome-loss"
		case 4:
			h["outcome_code"], h["outcome"], h["outcome_color"], h["outcome_color_token"] = 4, "dnf", "#8b5cf6", "outcome-dnf"
		}
		break
	}
}

// contextPlaylistPrefixes are matchmaking category prefixes that can head a playlist
// name, stripped for display (LevelUp internal/analysis/playlist_label.go). "ranked"
// is deliberately NOT in the list: it carries the ranked signal.
var contextPlaylistPrefixes = []string{
	"super husky raid", "super fiesta", "husky raid", "castle wars",
	"arena", "btb", "fiesta", "firefight", "gruntpocalypse",
	"tactical", "assault", "community",
}

// contextPlaylistLabel strips a leading category prefix ("Arena : X" -> "X") and
// capitalizes the first rune of the rest. No known prefix, or the playlist IS the
// category ("Fiesta"), returns the trimmed name unchanged.
func contextPlaylistLabel(name string) string {
	trimmed := strings.TrimSpace(name)
	low := strings.ToLower(trimmed)
	for _, p := range contextPlaylistPrefixes {
		if !strings.HasPrefix(low, p+" ") {
			continue
		}
		rest := strings.TrimSpace(strings.TrimLeft(trimmed[len(p):], " :"))
		if rest == "" {
			return trimmed
		}
		for _, r := range rest {
			return string(unicode.ToUpper(r)) + rest[len(string(r)):]
		}
	}
	return trimmed
}

func contextDocumentEvents(root *store.Root, id string, rows []contextJSON, t0 int64) ([]contextJSON, error) {
	events := []contextJSON{}
	raw, err := root.LoadReplay(id)
	if errors.Is(err, store.ErrNotFound) {
		return events, nil
	}
	if err != nil {
		return nil, err
	}
	decoded, err := gunzipBytes(raw)
	if err != nil {
		return nil, err
	}
	var doc contextDocument
	if err = json.Unmarshal(decoded, &doc); err != nil {
		return nil, err
	}
	names := map[string]string{}
	teams := map[string]int{}
	for _, row := range rows {
		xuid := textValue(row["xuid"])
		names[xuid] = textValue(row["gamertag"])
		if team, err := strconv.Atoi(strings.TrimPrefix(textValue(row["team_side"]), "t")); err == nil {
			teams[xuid] = team
		}
	}
	for _, kill := range doc.KillCauses {
		if int64(kill.FeedMS) < t0 {
			continue
		}
		event := contextJSON{"event_type": "kill", "event_time_ms": int64(kill.FeedMS) - t0, "actor_xuid": kill.Killer}
		if name := names[kill.Killer]; name != "" {
			event["actor_gamertag"] = name
		}
		if team, ok := teams[kill.Killer]; ok {
			event["actor_team_id"] = team
		}
		if kill.Victim != "" {
			event["victim_xuid"] = kill.Victim
			if name := names[kill.Victim]; name != "" {
				event["victim_gamertag"] = name
			}
			if team, ok := teams[kill.Victim]; ok {
				event["victim_team_id"] = team
			}
		}
		if kill.Category != "" {
			event["headshot"] = kill.Category == "Headshot"
		}
		events = append(events, event)
	}
	if err := decorateContextKills(root, id, events, rows, t0); err != nil {
		return nil, err
	}
	return events, nil
}

var isoDuration = regexp.MustCompile(`^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$`)

func contextTiming(header contextJSON, payload map[string]any, t0 int64) {
	info := object(payload["MatchInfo"])
	duration := textValue(info["Duration"])
	if duration == "" {
		duration = textValue(info["PlayableDuration"])
		t0 = 0
	}
	m := isoDuration.FindStringSubmatch(duration)
	if m == nil {
		return
	}
	hours, _ := strconv.ParseFloat(m[1], 64)
	minutes, _ := strconv.ParseFloat(m[2], 64)
	seconds, _ := strconv.ParseFloat(m[3], 64)
	value := int64(hours*3600+minutes*60+seconds) - t0/1000
	if value < 0 {
		value = 0
	}
	header["playable_duration_seconds"] = value
}

func contextT0(payload map[string]any) int64 {
	start, err := time.Parse(time.RFC3339Nano, textValue(object(payload["MatchInfo"])["StartTime"]))
	if err != nil {
		return 0
	}
	var joins []int64
	for _, v := range array(payload["Players"]) {
		p := object(v)
		info := object(p["ParticipationInfo"])
		if !strings.HasPrefix(textValue(p["PlayerId"]), "xuid(") || info["PresentAtBeginning"] != true {
			continue
		}
		joined, e := time.Parse(time.RFC3339Nano, textValue(info["FirstJoinedTime"]))
		if e == nil {
			joins = append(joins, joined.UnixMilli())
		}
	}
	if len(joins) == 0 {
		return 0
	}
	sort.Slice(joins, func(i, j int) bool { return joins[i] < joins[j] })
	v := joins[0]
	if joins[len(joins)-1]-v > 2000 {
		v = joins[len(joins)/2]
		if len(joins)%2 == 0 {
			v = (v + joins[len(joins)/2-1]) / 2
		}
	}
	t0 := v - start.UnixMilli()
	if t0 < 0 || t0 > 120000 {
		return 0
	}
	return t0
}
