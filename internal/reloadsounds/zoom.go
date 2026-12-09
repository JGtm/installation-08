// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package reloadsounds

// zoom.go — THE SCOPE-IN AND SCOPE-OUT SOUNDS. Every weapon whose sight (`west`) declares zoom
// levels names, per level, the sound the game plays when the player scopes in to it and the one
// when it scopes back out (weaponicons.ReadZoomSounds, the sight's `weapon zoom/zoom[]` records
// +0x10 and +0x2c). They live here, next to the hit sounds, because they are per-weapon
// first-person one-shots resolved from a tag field to a Wwise event exactly as hits.go does: the
// same take extraction (hitTakes, first-person event first), the same level, bus and delay from the
// event's node chain, the same take files and stale-file sweep. The viewer plays them on the
// followed player in first person when its zoom level rises or returns to none.

import (
	"fmt"

	"github.com/llampwall/infinite-theater-3d/internal/soundtags"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

// Zoom is one weapon's zoom sounds by zoom level (index = level - 1).
type Zoom struct {
	Levels []ZoomLevel `json:"levels"`
}

// ZoomLevel is one zoom level's sounds: the sound tags (8 hex digits, empty when the sight names
// none) and the takes their events draw from.
type ZoomLevel struct {
	InSound  string    `json:"inSound,omitempty"`
	In       []HitTake `json:"in"`
	OutSound string    `json:"outSound,omitempty"`
	Out      []HitTake `json:"out"`
}

// SkippedZoomLayout lists the weapons whose sight's zoom sound slots did not read as zoom.go expects.
const SkippedZoomLayout = "zoom-layout"

// zoom reads one weapon tag's zoom sounds; ok is false when its sight declares no zoom level or
// none of its levels names a sound with a take.
func (b *builder) zoom(id uint32) (Zoom, bool, error) {
	raw, err := b.tags.Extract(id)
	if err != nil {
		return Zoom{}, false, fmt.Errorf("weap %08x: %w", id, err)
	}
	zs, ok, err := weaponicons.ReadZoomSounds(raw, b.tags.Extract)
	if err != nil {
		// A sight laid out otherwise is recorded and the weapon stays silent, never misread.
		b.res.Silent[SkippedZoomLayout] = append(b.res.Silent[SkippedZoomLayout], fmt.Sprintf("%08x: %v", id, err))
		return Zoom{}, false, nil
	}
	if !ok {
		return Zoom{}, false, nil
	}
	var z Zoom
	heard := false
	for i := range zs.In {
		var lv ZoomLevel
		for _, slot := range []struct {
			snd  uint32
			name *string
			to   *[]HitTake
		}{{zs.In[i], &lv.InSound, &lv.In}, {zs.Out[i], &lv.OutSound, &lv.Out}} {
			if slot.snd == 0 {
				continue
			}
			*slot.name = fmt.Sprintf("%08x", slot.snd)
			takes, err := b.hitTakes(slot.snd, soundtags.FirstPersonEvent)
			if err == nil && takes == nil {
				takes, err = b.hitTakes(slot.snd, soundtags.Event)
			}
			if err != nil {
				return Zoom{}, false, fmt.Errorf("west %08x level %d snd! %08x: %w", zs.West, i+1, slot.snd, err)
			}
			*slot.to = takes
			heard = heard || len(takes) > 0
		}
		z.Levels = append(z.Levels, lv)
	}
	return z, heard, nil
}
