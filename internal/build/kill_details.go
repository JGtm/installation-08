// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"context"
	"fmt"

	"github.com/JGtm/halo-infinite-film-decoder/damagetag"
	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/killicon"
	"github.com/JGtm/halo-infinite-film-decoder/replay"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

type KillDetail struct {
	TimeMS          int    `json:"time_ms"`
	Killer          string `json:"killer"`
	AssistState     string `json:"assist_state,omitempty"`
	AssistGamertag  string `json:"assist_gamertag,omitempty"`
	KillerDamagePct *int   `json:"killer_damage_pct,omitempty"`
	AssistDamagePct *int   `json:"assist_damage_pct,omitempty"`
	WeaponKey       string `json:"weapon_key,omitempty"`
	WeaponLabel     string `json:"weapon_label,omitempty"`
	// KillfeedSprite is the stem of the game's kill feed atlas sprite for the damage
	// source (`killfeed-NN`, served as killfeed-NN.png from the weapon icon set). It is
	// set for weapons and also for the sources the weapon registry does not name (melee,
	// the spike grenade, splatter, falls), which carry no WeaponKey.
	KillfeedSprite string `json:"killfeed_sprite,omitempty"`
	// SourceTag is the fatal damage's `jpt!` tag (8 lowercase hex digits), the raw fact read
	// from the victim's dead state. The server resolves the weapon from it with the current
	// killicon rules (cmd/infinite-theater-3d kill_weapon.go), so a rule added after the match
	// was stored still reaches it; WeaponKey and KillfeedSprite are what the rules said at build.
	SourceTag string `json:"source_tag,omitempty"`
	// DecoderRev is the kill decoder's output revision (decfilm.Rev, `killsource-...`) that wrote the
	// line. The server re-decodes a match's kill details once when its file carries another one, so a
	// decoder fix that publishes more lines reaches the matches already stored.
	DecoderRev string `json:"decoder_rev,omitempty"`
}

// KillDetailsCurrent says whether stored kill details were written by the current kill decoder
// revision (decfilm.Rev). An empty list says nothing about its writer and is not current.
func KillDetailsCurrent(details []KillDetail) bool {
	for _, d := range details {
		if d.DecoderRev == decfilm.Rev {
			return true
		}
	}
	return false
}

// environmentSprite is the kill feed atlas sprite the extraction named `environment`
// (index.json). upstream killicon/neutral.go uses it for DEGAT_GLOBAL deaths
// (labels.tsv qualifies that class as "fall, environment").
var environmentSprite = killicon.NeutralSprites()[killicon.NeutralKindEnvironment]

// killSprite picks the kill feed sprite of a kill's damage source, in the order of
// specificity: the killicon bridge (weapons, grenades, vehicles, turrets, coils, melee),
// then the collision category (splatter, which no damage tag names), then the
// DEGAT_GLOBAL class (fall, environment). Anything else gets no sprite: a guessed icon
// would be a wrong claim about what killed the player.
func killSprite(k decfilm.Kill) (killicon.Icon, bool) {
	return sourceSprite(k.Source.Tag, k.Source.Category == decfilm.CategoryCollisionDamage, k.Source.Class)
}

// sourceSprite is killSprite on the raw facts of a damage source: its `jpt!` tag, whether its
// reporting category is the collision (splatter) one, and its damagetag class.
func sourceSprite(tag uint32, collision bool, class damagetag.Class) (killicon.Icon, bool) {
	if icon, ok := killicon.Lookup(tag); ok {
		return icon, true
	}
	if collision {
		return killicon.Splatter(), true
	}
	if class == damagetag.ClassGlobal && environmentSprite != "" {
		return killicon.Icon{Sprite: environmentSprite, Genre: killicon.GenreClasse}, true
	}
	return killicon.Icon{}, false
}

func killDetails(result *decfilm.Result, deaths []types.Death) []KillDetail {
	if result == nil || !result.LineByLinePublishable() {
		return nil
	}
	ids, _ := gamertagXUIDIndex(deaths)
	details := make([]KillDetail, 0, len(result.Kills))
	for _, k := range result.Kills {
		id, ok := ids[k.Feed.Killer]
		if !ok {
			continue
		}
		d := KillDetail{TimeMS: k.TimeMS, Killer: formatXUID(id), DecoderRev: decfilm.Rev}
		if k.Source.Tag != 0 {
			d.SourceTag = fmt.Sprintf("%08x", k.Source.Tag)
		}
		if k.Assist.Known {
			d.AssistState = "none"
			if k.Assist.Name != "" {
				d.AssistState = "named"
				d.AssistGamertag = k.Assist.Name
			}
		}
		if k.KillerDamage.Known {
			n := k.KillerDamage.Pct
			d.KillerDamagePct = &n
		}
		if k.AssistDamage.Known {
			n := k.AssistDamage.Pct
			d.AssistDamagePct = &n
		}
		if icon, ok := killSprite(k); ok {
			d.WeaponKey = icon.WeaponKey
			d.KillfeedSprite = icon.Sprite
			if k.Source.Named {
				d.WeaponLabel = k.Source.Display
			}
		}
		details = append(details, d)
	}
	return details
}

// filmKillDetails writes a kill-details line for each kill the counters and lives published
// (filmKills), from the fatal damage the film dates on the victim's dying life: its `jpt!` tag
// and reporting category. The line is keyed like the kill event the server builds from the same
// cause (killer id, FeedMs), so decorateContextKills joins them; a kill with no killer keeps the
// empty id, as its event does.
func filmKillDetails(causes []replay.KillCause, srcs []filmSource) []KillDetail {
	if len(causes) == 0 || len(causes) != len(srcs) {
		return nil
	}
	out := make([]KillDetail, 0, len(causes))
	for i, c := range causes {
		s := srcs[i]
		d := KillDetail{TimeMS: c.FeedMs, Killer: c.Killer, DecoderRev: decfilm.Rev}
		if s.Tag != 0 {
			d.SourceTag = fmt.Sprintf("%08x", s.Tag)
		}
		label, _ := damagetag.Lookup(s.Tag)
		if icon, ok := sourceSprite(s.Tag, c.Category == "CollisionDamage", label.Class); ok {
			d.WeaponKey = icon.WeaponKey
			d.KillfeedSprite = icon.Sprite
			if label.Name != "" && label.Publishable() {
				d.WeaponLabel = label.Name
			}
		}
		out = append(out, d)
	}
	return out
}

// DecodeKillDetails decodes only the kill feed of a stored film and returns its kill
// details: the part of Build that kill-details.json needs, without assembling the replay
// document. It serves the refresh of a kill-details.json written before a field existed.
func DecodeKillDetails(ctx context.Context, in Input) ([]KillDetail, error) {
	entry, err := resolveMapEntry(in)
	if err != nil {
		return nil, err
	}
	matchID := resolveMatchID(in)
	film, _ := loadFilm(ctx, in, matchID)
	if film == nil {
		return nil, fmt.Errorf("%w: %s", ErrUnreadable, in.ChunkDir)
	}
	res := decodeKills(ctx, matchID, film, entry)
	if res == nil {
		return nil, fmt.Errorf("kill feed of %s not decoded", matchID)
	}
	return killDetails(res, withFeedXUIDs(res, withFilmSeats(ctx, matchID, film, scanDeaths(ctx, matchID, film)))), nil
}
