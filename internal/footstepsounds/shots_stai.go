// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package footstepsounds

import (
	"fmt"
	"sort"
	"strconv"

	"github.com/llampwall/infinite-theater-3d/internal/soundtags"
)

// shots_stai.go exports a weapon shot's SOUND TAILS (version 22): the `stai` its fire sound tag
// names at +0x94 (soundtags.SoundTails), one rule for every weapon. The engine starts the entry
// of the LISTENER's weapon environment (index = the zone's `snde` +0x18, 0 default ... 9
// ExteriorOpen) in the same update as the shot, at the shot's emitter, with no delay, distance
// gate or volume of its own: an ordinary sound with its own event, radius, bank chain and
// attenuation (the Library's docs/research/sound-play-path.md, CONFIRMED but the emitter,
// INFERRED strong). The tail of a first-person shot starts in the same player context, so the
// shooter hears the tail tag's own first-person event when it has one
// (`0x140873c2e`/`0x140873c78`, CONFIRMED there).
//
// Only one-shot (`snd!`) tails are exported. The automatic weapons' fire is a looping sound whose
// stai names looping tails (`lsnd`, held for the parent's life and stopped by their Stop event:
// MA40 5a2b4a0e -> stai e2b02758 -> lsnd bb352ae3, `libtool sound bb352ae3 -tree`); a held tail
// needs the burst's hold, which this does not build yet (docs/TODO.md).

// shotStai reads a fire sound tag's stai and extracts every one-shot tail sound it names (third
// person and first person, once each across the whole build) into the manifest's StaiTails /
// StaiTailsFirstPerson, and returns the stai index -> tail key map (nil when the tag names no
// stai, or a stai of looping tails).
func (b *builder) shotStai(snd uint32) (map[string]string, error) {
	tag, err := b.tag(snd)
	if err != nil {
		return nil, nil //nolint:nilerr // a fire tag this install lacks has no tail
	}
	staiID := soundtags.SoundTails(tag.TagData())
	if staiID == 0 {
		return nil, nil
	}
	stai, err := b.tag(staiID)
	if err != nil {
		return nil, nil //nolint:nilerr // a stai this install lacks: no tail
	}
	if soundtags.StaiLoops(stai.TagData()) {
		b.res.Silent[ShotStaiLooping] = append(b.res.Silent[ShotStaiLooping], fmt.Sprintf("%08x:%08x", snd, staiID))
		return nil, nil
	}
	out := map[string]string{}
	for k, tid := range soundtags.StaiSounds(stai.TagData()) {
		if tid == 0 {
			continue
		}
		key := fmt.Sprintf("%08x", tid)
		if _, done := b.res.Manifest.StaiTails[key]; !done {
			f, err := b.soundTakes(tid)
			if err != nil {
				return nil, fmt.Errorf("footstepsounds: stai %08x tail %08x: %w", staiID, tid, err)
			}
			if len(f.Takes) == 0 {
				continue
			}
			fp, err := b.firstPersonTakes(tid)
			if err != nil {
				return nil, fmt.Errorf("footstepsounds: stai %08x tail %08x first person: %w", staiID, tid, err)
			}
			if b.res.Manifest.StaiTails == nil {
				b.res.Manifest.StaiTails = map[string]Footstep{}
			}
			b.res.Manifest.StaiTails[key] = f
			if len(fp.Takes) == 0 {
				// A player event that plays nothing: the shooter hears no tail (version 27).
				empty, err := b.firstPersonEventEmpty(tid)
				if err != nil {
					return nil, fmt.Errorf("footstepsounds: stai %08x tail %08x first person: %w", staiID, tid, err)
				}
				if empty {
					b.res.Manifest.StaiTailsFirstPersonEmpty = append(b.res.Manifest.StaiTailsFirstPersonEmpty, key)
					sort.Strings(b.res.Manifest.StaiTailsFirstPersonEmpty)
				}
			}
			if len(fp.Takes) > 0 {
				if b.res.Manifest.StaiTailsFirstPerson == nil {
					b.res.Manifest.StaiTailsFirstPerson = map[string]Footstep{}
				}
				b.res.Manifest.StaiTailsFirstPerson[key] = fp
			}
		}
		out[strconv.Itoa(k)] = key
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// ShotStaiLooping counts (in Result.Silent) the fire sounds whose stai names looping tails, not
// exported yet.
const ShotStaiLooping = "shot_stai_looping"
