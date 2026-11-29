// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

// kill_causes.go: the cause of each kill, an application-owned root key of the stored
// replay document. The published decoder does not carry it: its `eliminations[]` are read
// from the scoreboard counters (frame axis, no damage source), while the viewer and the
// match context date a kill on the kill feed's clock and name the source's class and its
// damage modifier. Both come from the killsource decode (decfilm.Result), which the
// application already runs for the kill details, so the layer is rebuilt here from it and
// written next to the decoder's document.

import (
	"strconv"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// KillCause is the cause of one kill: the nature of the fatal damage source and its damage
// modifier, read in the victim's dead state (killsource).
type KillCause struct {
	// FeedMs is the instant of the kill on the kill feed's clock, as NeutralDeath.FeedMs: the
	// client applies the same realignment it applies to its feed lines.
	FeedMs int `json:"feedMs"`
	// Killer is the credited player's xuid; Victim the victim's, absent for a bot victim
	// (no xuid). The pair (Killer, FeedMs) joins the feed line.
	Killer string `json:"killer"`
	Victim string `json:"victim,omitempty"`
	// Class is the source's nature as a stable identifier: `weapon`, `melee`, `grenade`,
	// `vehicle`, `explosive`, `environment`, `unknown`.
	Class string `json:"class"`
	// Category is the damage modifier under its engine name (`Headshot`, `SilentMelee` the
	// assassination, `CollisionDamage` the splatter, `AttachedDamage` the stick...); absent
	// when it is `None`.
	Category string `json:"category,omitempty"`
}

// Document is the replay document the application stores and serves: the decoder's
// document, plus the root keys the application owns. The embedded document marshals flat,
// so the stored JSON is the decoder's with `killCauses` added; every step that reads the
// stored document into a struct and writes it back must use this type, or the key is lost.
type Document struct {
	replay.ReplayDocument
	// KillCauses are the kill causes of the players who have a published track.
	KillCauses []KillCause `json:"killCauses,omitempty"`
}

// killCausesOf resolves the kill causes from the killsource pass: one per kill whose killer
// is resolved against the film's own death feed, and who has a published track (a cause
// without a track meets no feed line to decorate, the same rule as the neutral deaths).
// Without a killsource decode, or with the line-by-line gate closed, there are none: the
// document publishes the silence.
func killCausesOf(res *decfilm.Result, deaths []types.Death, tracks []replay.Track) []KillCause {
	if res == nil || !res.LineByLinePublishable() {
		return nil
	}
	byGamertag, _ := gamertagXUIDIndex(deaths)
	return killCausesFrom(res, byGamertag, publishedXUIDs(tracks))
}

// KillCausesOfDocument is killCausesOf for a caller that holds the killsource decode and the
// published replay document but not the film's death feed: the gamertag of a kill line resolves
// to an xuid through the document's roster (the name the film writes beside each human's xuid),
// and the published tracks are the document's. A name two xuids share enters no index, as in the
// death feed, and a bot (no xuid) never does. The result is the key the build writes, so a host
// can add it to its own copy of the document without decoding the film a second time.
func KillCausesOfDocument(res *decfilm.Result, doc replay.ReplayDocument) []KillCause {
	if res == nil || !res.LineByLinePublishable() {
		return nil
	}
	return killCausesFrom(res, rosterXUIDIndex(doc.Roster), publishedXUIDs(doc.Tracks))
}

// publishedXUIDs is the set of xuids that have a published track.
func publishedXUIDs(tracks []replay.Track) map[string]bool {
	published := make(map[string]bool, len(tracks))
	for _, t := range tracks {
		if t.XUID != "" {
			published[t.XUID] = true
		}
	}
	return published
}

// rosterXUIDIndex builds the gamertag -> xuid table from the document's roster, with
// gamertagXUIDIndex's rules: a name seen under two xuids enters no table, and an entry without a
// name or an xuid (a bot) is skipped.
func rosterXUIDIndex(roster []replay.RosterEntry) map[string]uint64 {
	out := make(map[string]uint64, len(roster))
	ambiguous := map[string]bool{}
	for _, e := range roster {
		if e.Name == "" || e.XUID == "" || ambiguous[e.Name] {
			continue
		}
		xuid, err := strconv.ParseUint(e.XUID, 10, 64)
		if err != nil {
			continue
		}
		if first, seen := out[e.Name]; seen && first != xuid {
			ambiguous[e.Name] = true
			delete(out, e.Name)
			continue
		}
		out[e.Name] = xuid
	}
	return out
}

// killCausesFrom is the resolution both entry points share: one cause per kill whose killer is
// named by byGamertag and has a published track.
func killCausesFrom(res *decfilm.Result, byGamertag map[string]uint64, published map[string]bool) []KillCause {
	var out []KillCause
	for _, k := range res.Kills {
		killer, ok := byGamertag[k.Feed.Killer]
		if !ok || !published[formatXUID(killer)] {
			continue
		}
		cause := KillCause{
			FeedMs:   k.TimeMS,
			Killer:   formatXUID(killer),
			Class:    string(k.Source.Class),
			Category: categoryOf(k.Source.Category),
		}
		if victim, ok := byGamertag[k.Victim]; ok {
			cause.Victim = formatXUID(victim)
		}
		out = append(out, cause)
	}
	return out
}

// categoryOf renders the damage modifier under its engine name (the stable identifiers of
// the document contract), empty when it is None.
func categoryOf(c decfilm.Category) string {
	names := []string{"None", "Headshot", "HeadshotMultiplier", "SilentMelee", "CollisionDamage", "AttachedDamage", "WeakSpot", "ChainedProjectile", "SweetHeat", "VehicleTransferDamage"}
	if c < 0 || int(c) >= len(names) {
		return ""
	}
	if c == decfilm.CategoryNone {
		return ""
	}
	return names[c]
}
