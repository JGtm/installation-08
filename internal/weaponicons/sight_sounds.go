// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import "fmt"

// sight_sounds.go — A SIGHT'S ZOOM SOUNDS. The sound the game plays when the player scopes in or
// back out is a field of the sight's zoom record, the same `weapon zoom/zoom[]` block (west root
// 0x26c, records 260 bytes) that holds the magnification: `zoom in sound` at record +0x10 and
// `zoom out sound` at +0x2c, each a `snd!` reference, one record per zoom level (infinite-library
// docs/research/scope-zoom.md "Zoom sounds", CONFIRMED by `libtool tag` on the S7's sight 0040d6f6:
// level 1 in f8a04fd6, level 2 in df054b96, both out df67450c; the Bandit's and BR75's sights name
// 33d4dfaa / f1cf674e). It is not a frame event of any first-person clip. Read apart from ReadSight
// so a sight whose sound slots read otherwise never costs the weapon its zoom.

const (
	westZoomOffInSound  = 0x10
	westZoomOffOutSound = 0x2c
	groupSound          = "snd!"
)

// ZoomSounds is a sight's zoom sounds per level (index = level - 1), snd! GlobalIDs, 0 where the
// record names none.
type ZoomSounds struct {
	West uint32
	In   []uint32
	Out  []uint32
}

// ReadZoomSounds follows a `weap` tag's frame to its sight, as ReadSight does, and reads each zoom
// level's zoom in and zoom out sound. ok is false (nil error) when the weapon has no sight or its
// sight declares no zoom level.
func ReadZoomSounds(weap []byte, extract func(uint32) ([]byte, error)) (ZoomSounds, bool, error) {
	w, err := openSightTag(weap)
	if err != nil {
		return ZoomSounds{}, false, err
	}
	frameID, err := w.rootRef(weapOffFrame, groupFrame)
	if err != nil || frameID == 0 {
		return ZoomSounds{}, false, err
	}
	westID, err := frameSight(frameID, extract)
	if err != nil || westID == 0 {
		return ZoomSounds{}, false, err
	}
	raw, err := extract(westID)
	if err != nil {
		return ZoomSounds{}, false, err
	}
	zs, err := readZoomSounds(raw)
	if err != nil {
		return ZoomSounds{}, false, err
	}
	zs.West = westID
	return zs, len(zs.In) > 0, nil
}

// readZoomSounds reads the zoom records' sound references of one west tag, each checked against
// the snd! group.
func readZoomSounds(raw []byte) (ZoomSounds, error) {
	t, err := openSightTag(raw)
	if err != nil {
		return ZoomSounds{}, err
	}
	recs, err := t.rootRecords(westOffZoom, westZoomStride)
	if err != nil {
		return ZoomSounds{}, err
	}
	if len(recs) > maxZoomLevels {
		return ZoomSounds{}, fmt.Errorf("%d zoom levels", len(recs))
	}
	var zs ZoomSounds
	for _, r := range recs {
		in, err := refOfGroup(raw, r+westZoomOffInSound, groupSound)
		if err != nil {
			return ZoomSounds{}, err
		}
		out, err := refOfGroup(raw, r+westZoomOffOutSound, groupSound)
		if err != nil {
			return ZoomSounds{}, err
		}
		zs.In = append(zs.In, in)
		zs.Out = append(zs.Out, out)
	}
	return zs, nil
}
