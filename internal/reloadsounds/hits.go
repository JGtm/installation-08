// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package reloadsounds

// hits.go — THE SHOOTER'S HIT AND KILL SOUNDS. A weapon's damage names them: its first barrel's
// projectile (`proj`) names its impact damage effect (`jpt!`, root +0xa00), the damage effect its
// damage effect sounds (`desd`, root +0x38c), and the desd one sound tag (`snd!`) per case, the
// shooter's ("dealt") first and the victim's ("received") after (infinite-library
// docs/research/hud-reticle.md, "Sounds", the Z-15 desd layout, CONFIRMED on all 37 indexed desd).
// The viewer plays the shooter's on the followed player in first person: the hit tick's sound on
// each hit, the friendly hit's on a teammate, the shield break when his hit empties a shield, the
// kill confirm on a kill, the headshot kill on a headshot kill. The shield break's media (1773138b,
// shared by the sandbox) is in four of Jordan's captures (r 0.52 to 0.91, infinite-library
// docs/research/hud-reticle.md).

import (
	"fmt"
	"math"
	"slices"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
	"github.com/llampwall/infinite-theater-3d/internal/soundtags"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

// The chain's offsets, each a root tag reference checked against its group.
const (
	projOffImpactDamage   = 0xa00 // proj -> jpt! "impact damage"
	jptOffDamageSounds    = 0x38c // jpt! -> desd "damage effect sounds" (the Library quotes +0x394, its id field; the root's only desd reference starts here on every weapon's jpt!)
	desdOffDealtHit       = 0x18  // "dealt normal hit" (weakpoint and model hit name the same snd!)
	desdOffDealtLethal    = 0xf8  // "dealt lethal hit"
	desdOffDealtLethalHit = 0x114 // "dealt lethal weakpoint hit" (the headshot kill)
	desdOffDealtFriendly  = 0xdc  // "dealt friendly hit" (manifest v5)
	desdOffDealtShield    = 0x184 // "dealt shield break" (manifest v5)
)

// Hits is one weapon's shooter sounds: each the takes its sound tag's event draws from, empty when
// the weapon's damage names none.
type Hits struct {
	Hit          []HitTake `json:"hit"`
	Kill         []HitTake `json:"kill"`
	HeadshotKill []HitTake `json:"headshotKill"`
	FriendlyHit  []HitTake `json:"friendlyHit"`
	ShieldBreak  []HitTake `json:"shieldBreak"`
}

// HitTake is one take of a hit or kill sound and its start delay: the summed initial delay of its
// Wwise node chain (wwise.MediaMix.InitialDelaySec), how long after the hit the game starts it.
type HitTake struct {
	Take
	DelayMs int `json:"delayMs"`
}

// hits reads one weapon tag's shooter sounds; ok is false when its damage names no desd (a melee
// weapon's barrel-less tag, a projectile without impact damage).
func (b *builder) hits(id uint32) (Hits, bool, error) {
	raw, err := b.tags.Extract(id)
	if err != nil {
		return Hits{}, false, fmt.Errorf("weap %08x: %w", id, err)
	}
	shot, err := weaponicons.ReadBarrelShot(raw)
	if err != nil || shot.Projectile == 0 {
		return Hits{}, false, nil //nolint:nilerr // a weapon without a readable barrel fires nothing
	}
	desd, err := b.follow(shot.Projectile, []step{{projOffImpactDamage, "jpt!"}, {jptOffDamageSounds, "desd"}})
	if err != nil {
		// A damage chain laid out otherwise (a reference of another group where one is read) is
		// recorded and the weapon stays silent, never misread.
		b.res.Silent[SkippedHitsLayout] = append(b.res.Silent[SkippedHitsLayout], fmt.Sprintf("%08x: %v", id, err))
		return Hits{}, false, nil
	}
	if desd == 0 {
		return Hits{}, false, nil
	}
	raw, err = b.tags.Extract(desd)
	if err != nil {
		return Hits{}, false, fmt.Errorf("desd %08x: %w", desd, err)
	}
	var h Hits
	for _, slot := range []struct {
		off int
		to  *[]HitTake
	}{{desdOffDealtHit, &h.Hit}, {desdOffDealtLethal, &h.Kill}, {desdOffDealtLethalHit, &h.HeadshotKill},
		{desdOffDealtFriendly, &h.FriendlyHit}, {desdOffDealtShield, &h.ShieldBreak}} {
		snd, err := weaponicons.RootRef(raw, slot.off, "snd!")
		if err != nil {
			// A looping sound (`lsnd`, the beam weapons' continuous hit) is not a one-shot the
			// viewer plays on a hit: recorded, left silent.
			if loop, lerr := weaponicons.RootRef(raw, slot.off, "lsnd"); lerr == nil {
				b.res.Silent[SkippedHitsLoop] = append(b.res.Silent[SkippedHitsLoop], fmt.Sprintf("%08x: lsnd %08x", id, loop))
				continue
			}
			return Hits{}, false, fmt.Errorf("desd %08x +%#x: %w", desd, slot.off, err)
		}
		if snd == 0 {
			continue
		}
		// The shooter hears the first-person event (the camera's own player); a tag without one
		// falls back to its third-person event.
		takes, err := b.hitTakes(snd, soundtags.FirstPersonEvent)
		if err == nil && takes == nil {
			takes, err = b.hitTakes(snd, soundtags.Event)
		}
		if err != nil {
			return Hits{}, false, fmt.Errorf("desd %08x +%#x snd! %08x: %w", desd, slot.off, snd, err)
		}
		*slot.to = takes
	}
	if h.Hit == nil && h.Kill == nil && h.HeadshotKill == nil && h.FriendlyHit == nil && h.ShieldBreak == nil {
		return Hits{}, false, nil
	}
	return h, true, nil
}

// SkippedHitsLayout lists the weapons whose damage chain did not read as hits.go expects.
const SkippedHitsLayout = "hits-layout"

// SkippedHitsMedia lists the media a hit or kill event names that no installed bank or package
// carries (the event's other media still play).
const SkippedHitsMedia = "hits-media-missing"

// SkippedHitsLoop lists the weapons whose hit or kill slot names a looping sound (lsnd).
const SkippedHitsLoop = "hits-loop"

// hitTakes extracts the takes of one sound tag's event (eventOf), skipping a media the install
// does not carry instead of failing the build.
func (b *builder) hitTakes(snd uint32, eventOf func(*announcer.Tag) (uint32, uint32, bool)) ([]HitTake, error) {
	tag, err := b.tag(snd)
	if err != nil {
		return nil, err
	}
	event, bankTag, ok := eventOf(tag)
	if !ok {
		return nil, nil
	}
	bk, err := b.media.Bank(bankTag)
	if err != nil {
		return nil, err
	}
	mix := bk.EventMediaMix(event)
	var takes []HitTake
	for _, id := range bk.EventMedia(event) {
		t, ok, err := b.extract(bk, id)
		if err != nil {
			if s := fmt.Sprintf("%08x: %d", snd, id); !slices.Contains(b.res.Silent[SkippedHitsMedia], s) {
				b.res.Silent[SkippedHitsMedia] = append(b.res.Silent[SkippedHitsMedia], s)
			}
			continue
		}
		if ok {
			takes = append(takes, HitTake{Take: t.withMix(mix[id], b.media.NormalizeDB(mix[id], id)), DelayMs: int(math.Round(mix[id].InitialDelaySec * 1000))})
		}
	}
	return takes, nil
}

type step struct {
	off   int
	group string
}

// follow walks root references from tag `id`; 0 when one is unset or a tag is not installed.
func (b *builder) follow(id uint32, steps []step) (uint32, error) {
	for _, s := range steps {
		raw, err := b.tags.Extract(id)
		if err != nil {
			return 0, nil //nolint:nilerr // a tag the install does not carry ends the chain
		}
		next, err := weaponicons.RootRef(raw, s.off, s.group)
		if err != nil {
			return 0, fmt.Errorf("%08x +%#x: %w", id, s.off, err)
		}
		if id = next; id == 0 {
			return 0, nil
		}
	}
	return id, nil
}
