// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

// objective_carrier.go — THE OBJECTIVE CARRIER'S NAVPOINT and where the objective navpoints stand
// (the Library's docs/research/objective-navpoint.md, sections 4 and 6):
//
//   - The delivery parcel makes a second navpoint while an object is carried,
//     `mp_object_carrier` (`nvpt` 6ec0695c), parented to the carrying unit. It has no elements of
//     its own, only the state groups `objective_type` and `objective_affiliation`; the art they
//     drive is the player navpoint template's (`nvpt` b3b614b1) group 91c00165, 125 UI units above
//     the anchor: a fill and an outline of `bitm` 666f3d4f by `objective_affiliation` (the diamond
//     2/3 for neutral and enemy, the circle 5/6 for friendly, in white / enemy / friendly), a spotted
//     ring over the outline, and the outlined glyph of `bitm` 32806c27 by `objective_type` (flag 8,
//     ball 15). INFERRED: that the carrier navpoint shows this template's art (its states are the
//     template's groups, by name).
//   - Heights (CONFIRMED): the engine places a navpoint parented to an object (the exe's
//     0x1414723d0) at the object's marker `chud_nav_point` (the navpoint's default marker, global
//     0x144c297b4), lowered to its `head` marker + 0.125 when that is lower, then adds the object's
//     `navpoint vertical offset` times 0.328084 (0x1437e9714) and the script's position offset
//     (`Navpoint_SetPositionOffset`, world units). The scripts' offsets are read from their
//     HavokScript bytecode: `parcel_deliver_object.lua` (`hsc*` 748242e3) CONFIG
//     `objectNavpointZOffset` 0.1 and `carrierNavpointZOffset` 0.3; the flag parcel (`hsc*`
//     d5752b8c) sets the object's to its `flagNavpointZOffset` 0.

import (
	"encoding/binary"
	"fmt"
	"math"
	"sort"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
)

const (
	playerNavpointTemplate = 0xb3b614b1
	carrierGroup           = 0x91c00165

	elCarrierFill    = 0xfb169ada
	elCarrierOutline = 0x3aadf6d3
	elCarrierRing    = 0xceb8b5e5
	elCarrierGlyph   = 0x104193f0

	stateAffiliation = 0x78db8a2b // "objective_affiliation"
	stateCarrierType = 0x7475ba9d // "objective_type"
)

// The engine's constants for a navpoint's height (exe, CONFIRMED; see the file comment).
const (
	// navpointOffsetScale multiplies an object's `navpoint vertical offset` (0x1437e9714).
	navpointOffsetScale = 0.328084
	// navpointHeadClamp: the anchor is never above the `head` marker by more than this (0x143cd8884).
	navpointHeadClamp = 0.125
)

// objectiveScriptOffsets are the parcel scripts' position offsets of the object's navpoint (world
// units, up): the flag parcel sets 0; the ball keeps the delivery parcel's 0.1 (INFERRED: no indexed
// script overrides it, the Oddball's mode script ships in the game variant).
var objectiveScriptOffsets = map[string]float32{"flag": 0, "ball": 0.1}

// carrierScriptOffset is the delivery parcel's `carrierNavpointZOffset` (world units, up).
const carrierScriptOffset = 0.3

// ObjectiveObjectIDs returns the objects the waypoint rides, by object type ("flag", "ball").
func ObjectiveObjectIDs() map[string]uint32 {
	out := make(map[string]uint32, len(objectiveObjects))
	for k, v := range objectiveObjects {
		out[k] = v
	}
	return out
}

// ObjectiveCarrierState is what one `objective_affiliation` state shows.
type ObjectiveCarrierState struct {
	Fill    ObjectiveSprite `json:"fill"`
	Outline ObjectiveSprite `json:"outline"`
	// Ring is the spotted ring (ceb8b5e5): at rest the outline's image, frame and color.
	Ring ObjectiveSprite `json:"ring"`
}

// ObjectiveCarrier is the carrier's navpoint: its art, its offset from the anchor (UI units,
// positive down) and its heights.
type ObjectiveCarrier struct {
	OffsetX float32                          `json:"offsetX"`
	OffsetY float32                          `json:"offsetY"`
	States  map[string]ObjectiveCarrierState `json:"states"`
	// Glyphs: per object type, the outlined glyph; its Color is "" (the element names none: the
	// bitmap's own colors).
	Glyphs map[string]ObjectiveSprite `json:"glyphs"`
	// ZOffset is the script's offset above the carrier's anchor (world units).
	ZOffset float32 `json:"zOffset"`
	// HeadClamp: the anchor is at most this far above the unit's `head` marker (world units).
	HeadClamp float32 `json:"headClamp"`
}

// carrierNvnmIDs lists the animation groups the template's two objective state groups name.
func carrierNvnmIDs(template []byte) ([]uint32, error) {
	w, err := openWeapTag(template)
	if err != nil {
		return nil, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return nil, err
	}
	seen := map[uint32]bool{}
	var out []uint32
	for group, states := range map[uint32][]string{stateAffiliation: objectiveOwnerships, stateCarrierType: objectiveTypes} {
		for _, s := range states {
			for _, field := range []int{navStateColorTL, navImageTimeline} {
				tls, _ := navStateTimelines(w, root, group, announcer.StringID(s), field)
				for _, t := range tls {
					if !seen[t.group] {
						seen[t.group] = true
						out = append(out, t.group)
					}
				}
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

// ReadObjectiveCarrier reads the carrier navpoint's art from the player navpoint template and the
// animation groups its timelines name (by id).
func ReadObjectiveCarrier(template []byte, anims map[uint32][]byte) (ObjectiveCarrier, error) {
	c := ObjectiveCarrier{ZOffset: carrierScriptOffset, HeadClamp: navpointHeadClamp}
	w, err := openWeapTag(template)
	if err != nil {
		return c, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return c, err
	}
	t := template
	u := func(i int) uint32 { return binary.LittleEndian.Uint32(t[i:]) }
	f := func(i int) float32 { return math.Float32frombits(u(i)) }

	groups := w.childBlock(root, 0x44)
	ga, gs := w.blockAbs(groups)
	if ga < 0 || gs%navGroupSize != 0 {
		return c, fmt.Errorf("carrier navpoint: unexpected element groups")
	}
	base := map[uint32]ObjectiveSprite{}
	for g := 0; g*navGroupSize < gs; g++ {
		if u(ga+g*navGroupSize) != carrierGroup {
			continue
		}
		c.OffsetX = f(ga + g*navGroupSize + 0x0c)
		c.OffsetY = f(ga + g*navGroupSize + 0x10)
		ia, is := w.blockAbs(w.childBlock(groups, g*navGroupSize+navGroupImages))
		for _, name := range []uint32{elCarrierFill, elCarrierOutline, elCarrierRing, elCarrierGlyph} {
			x, ok := navElement(t, ia, is, navElementSize, name)
			if ia < 0 || !ok {
				continue
			}
			want := uint32(objectiveShapes)
			if name == elCarrierGlyph {
				want = objectiveArrowSprite
			}
			if u(x+0x44) != want {
				return c, fmt.Errorf("carrier navpoint: element %08x shows bitmap %08x, want %08x", name, u(x+0x44), want)
			}
			s := ObjectiveSprite{
				NavpointSprite: NavpointSprite{Frame: int(int32(u(x + 0x58))), Width: f(x + 0x10), Height: f(x + 0x14)},
				Z:              int(int32(u(x + 0x0c))),
			}
			if col := u(x + 0x18); col != 0 && col != 0xffffffff {
				s.Color = navColorName(col)
			}
			base[name] = s
		}
	}
	if len(base) != 4 {
		return c, fmt.Errorf("carrier navpoint: %d of 4 images in group %08x", len(base), carrierGroup)
	}
	apply := func(group uint32, state string, sprites map[uint32]*ObjectiveSprite) error {
		found := false
		for _, field := range []int{navImageTimeline, navStateColorTL} {
			tls, ok := navStateTimelines(w, root, group, announcer.StringID(state), field)
			found = found || ok
			for _, tl := range tls {
				a, ok := anims[tl.group]
				if !ok {
					return fmt.Errorf("animation group %08x not given", tl.group)
				}
				v, isFrame, err := navAnimValue(a, tl.anim)
				if err != nil {
					return fmt.Errorf("state %s: %w", state, err)
				}
				for _, tg := range tl.targets {
					s, ok := sprites[tg[0]]
					if !ok {
						continue
					}
					switch {
					case isFrame && tg[1] == propFrameIndex:
						s.Frame = int(v)
					case !isFrame && tg[1] == propColor:
						s.Color = navColorName(v)
					}
				}
			}
		}
		if !found {
			return fmt.Errorf("no state %s", state)
		}
		return nil
	}
	c.States = map[string]ObjectiveCarrierState{}
	for _, s := range objectiveOwnerships {
		fill, outline, ring := base[elCarrierFill], base[elCarrierOutline], base[elCarrierRing]
		if err := apply(stateAffiliation, s, map[uint32]*ObjectiveSprite{elCarrierFill: &fill, elCarrierOutline: &outline, elCarrierRing: &ring}); err != nil {
			return c, fmt.Errorf("carrier navpoint: %w", err)
		}
		if fill.Color == "" || outline.Color == "" || ring.Color == "" {
			return c, fmt.Errorf("carrier navpoint: state %s leaves a color unset", s)
		}
		c.States[s] = ObjectiveCarrierState{Fill: fill, Outline: outline, Ring: ring}
	}
	c.Glyphs = map[string]ObjectiveSprite{}
	for _, typ := range objectiveTypes {
		glyph := base[elCarrierGlyph]
		if err := apply(stateCarrierType, typ, map[uint32]*ObjectiveSprite{elCarrierGlyph: &glyph}); err != nil {
			return c, fmt.Errorf("carrier navpoint: %w", err)
		}
		if glyph.Frame == base[elCarrierGlyph].Frame {
			return c, fmt.Errorf("carrier navpoint: object type %s sets no glyph frame", typ)
		}
		c.Glyphs[typ] = glyph
	}
	return c, nil
}
