// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

// objective_navpoint.go — THE OBJECTIVE WAYPOINT over the CTF flag and the Oddball, read from its
// navpoint tags (the Library's docs/research/objective-navpoint.md):
//
//   - The parcel script `parcel_deliver_object.lua` (`hsc*` 748242e3) names the presentation
//     `mp_deliver_object` (`nvpt` 9fbf5c34), whose template `nvpt` d8bbeda5 (`mp_objective`) owns
//     the elements. CTF's `parcel_flag.lua` sets its `object_type` to `flag`; the Oddball's `ball`
//     is INFERRED (its mode script ships in the game variant, not the install).
//   - Its state group `ownership_state` picks the shape and the color: `neutral` and `enemy` show
//     the diamond (frames 2 fill / 3 outline of `bitm` 666f3d4f), `friendly` the circle (5 / 6);
//     the fill, the outline and the distance take the navpoint color `navpoint_white`, `enemy` or
//     `friendly`. The glyph stays `navpoint_white`.
//   - Its state group `object_type` sets the glyph's frame of `bitm` ebaaf3b4 (solid white glyphs):
//     `flag` 8, `ball` 15.
//   - The distance is the number element `distance` of the group 80 UI units below the icon, in
//     `normative_pro_bold_italic`; off screen, the rotated arrow of the `offscreen` group.
//
// Every value is read from the tags: each state's image and color timelines are resolved through
// their animation group (`nvnm`, records 0x94: color tracks +0x30, 0x20 each with the value at
// +0x1c; image tracks +0x58, 8 each with the frame at +4) to the element they target.
// The radial progress meters are read for the zone's capture ring (ReadZoneMeters).
// NOT READ: the hint text, the slashed circle.

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
)

const (
	objectiveNavpoint    = 0x9fbf5c34 // mp_deliver_object
	objectiveTemplate    = 0xd8bbeda5 // mp_objective
	objectiveShapes      = 0x666f3d4f
	objectiveGlyphSheet  = 0xebaaf3b4
	objectiveArrowSprite = 0x32806c27

	elObjectiveFill     = 0x40892f58
	elObjectiveOutline  = 0x33dc8b34
	elObjectiveGlyph    = 0x68b780be
	elObjectiveDistance = 0x9a28fa2a // "distance"
	elObjectiveArrow    = 0xdaf20cc5

	stateOwnership = 0xb8b4ee7b // "ownership_state"
	stateObjType   = 0xb16f0b03 // "object_type"

	propFrameIndex = 0x5ecbf07e // "frameindex"
	propColor      = 0x6748b9c2 // "color"

	navStateColorTL = 0x04 // a visual state's color animation timelines
	navTimelineGrp  = 0x0c // a timeline's animation group (tag reference id)
	navTimelineTgts = 0x24 // a timeline's target properties (0xc each: track, element, property)
	nvnmAnimations  = 0x10 // the root's animations block, after the vtable and the internal struct
	nvnmColorTracks = 0x30
	nvnmTrackSize   = 0x20
	nvnmTrackValue  = 0x1c
)

// objectiveOwnerships are the ownership states the export reads, in their game names.
var objectiveOwnerships = []string{"neutral", "enemy", "friendly"}

// objectiveTypes are the object types the export reads (the CTF flag and the Oddball).
var objectiveTypes = []string{"flag", "ball"}

// ObjectiveSprite is one image of the waypoint: its frame, size (UI units), z-order and color name.
type ObjectiveSprite struct {
	NavpointSprite
	Z int `json:"z"`
	// Color is the navpoint color it draws in: "white", "enemy" or "friendly".
	Color string `json:"color"`
}

// ObjectiveOwnership is what one ownership state shows.
type ObjectiveOwnership struct {
	Fill          ObjectiveSprite `json:"fill"`
	Outline       ObjectiveSprite `json:"outline"`
	DistanceColor string          `json:"distanceColor"`
}

// ObjectiveNavpoint is the objective waypoint, read from the game.
type ObjectiveNavpoint struct {
	States map[string]ObjectiveOwnership `json:"states"`
	Glyphs map[string]ObjectiveSprite    `json:"glyphs"`
	Arrow  ObjectiveSprite               `json:"arrow"`
	// ArrowOffset is the arrow element's word +0x5c: INFERRED, as the ping's, to be its distance
	// from the icon's center along its direction (UI units).
	ArrowOffset float32 `json:"arrowOffset"`
	// DistanceOffsetY is the distance group's offset from the icon's center (UI units, positive down).
	DistanceOffsetY float32 `json:"distanceOffsetY"`
	DistanceSize    uint32  `json:"distanceSize"`
	DistanceFont    string  `json:"distanceFont"`
	// Colors are the navpoint color table's values of the names used ("white"); "enemy" and
	// "friendly" are the viewpoint's team colors in the view.
	Colors map[string]string `json:"colors,omitempty"`
	// Objects are the objects the waypoint rides, by object type ("flag", "ball").
	Objects map[string]ObjectiveObject `json:"objects"`
	// NavpointOffsetScale multiplies an object's NavpointOffset into world units (the exe's
	// 0.328084, objective_carrier.go).
	NavpointOffsetScale float32 `json:"navpointOffsetScale"`
	// Carrier is the carrying unit's navpoint (`mp_object_carrier`, objective_carrier.go).
	Carrier *ObjectiveCarrier `json:"carrier,omitempty"`
	// ZoneGlyphs are the zone waypoint's glyphs (`mp_control_area`), by control point: "koth",
	// "a".."f". The zone waypoint shares States and Arrow with the objects'.
	ZoneGlyphs map[string]ObjectiveSprite `json:"zoneGlyphs,omitempty"`
	// ZoneMeters are the template's radial progress meters, by the ownership state that shows
	// each (the diamond's for neutral and enemy, the circle's for friendly); see ReadZoneMeters.
	ZoneMeters map[string]ObjectiveSprite `json:"zoneMeters,omitempty"`
}

// THE PROGRESS RING: the template d8bbeda5 has two Radial Meter elements (group 0, `libtool
// navpoint mp_control_area`, `libtool tag d8bbeda5`: element +0x10 width, +0x14 height, +0x0c
// draw order, +0x3c bitmap reference (id +0x44), +0x58 frame, +0x5c fill color, +0x60 progress):
// 727fd251 150x150 on `bitm` 4d835c56 (the diamond) and 47e1f701 116x116 on `bitm` 89092604 (the
// circle). `ownership_state` sizes them (CONFIRMED, its float timelines): neutral and enemy set
// 727fd251 to 1 and 47e1f701 to 0, friendly the reverse. `has_progress` colors the shown one with
// the capturing side's navpoint color (neutral/contested navpoint_white, enemy, friendly); the
// game fills it with `Navpoint_SetBarProgress`.
const (
	elZoneMeterDiamond = 0x727fd251
	elZoneMeterCircle  = 0x47e1f701
	zoneMeterDiamond   = 0x4d835c56
	zoneMeterCircle    = 0x89092604
)

// zoneMeterOwnership maps each meter to the ownership states that show it.
var zoneMeterOwnership = map[uint32][]string{elZoneMeterDiamond: {"neutral", "enemy"}, elZoneMeterCircle: {"friendly"}}

// ReadZoneMeters reads the two radial meters from the template. The group's element blocks are
// searched for the named records (each is checked by its name and its bitmap id).
func ReadZoneMeters(template []byte) (map[uint32]ObjectiveSprite, error) {
	tw, err := openWeapTag(template)
	if err != nil {
		return nil, err
	}
	troot, err := tw.rootBlock()
	if err != nil {
		return nil, err
	}
	u := func(i int) uint32 { return binary.LittleEndian.Uint32(template[i:]) }
	f := func(i int) float32 { return math.Float32frombits(u(i)) }
	want := map[uint32]uint32{elZoneMeterDiamond: zoneMeterDiamond, elZoneMeterCircle: zoneMeterCircle}
	out := map[uint32]ObjectiveSprite{}
	groups := tw.childBlock(troot, 0x44)
	_, gs := tw.blockAbs(groups)
	for g := 0; g*navGroupSize < gs; g++ {
		for blk := 0x30; blk+0x14 <= navGroupSize; blk += 0x14 {
			ba, bs := tw.blockAbs(tw.childBlock(groups, g*navGroupSize+blk))
			if ba < 0 {
				continue
			}
			for _, stride := range []int{0x64, 0x68, 0x6c, 0x70} {
				if bs%stride != 0 {
					continue
				}
				for name, bmp := range want {
					if _, done := out[name]; done {
						continue
					}
					if x, ok := navElement(template, ba, bs, stride, name); ok && u(x+0x44) == bmp {
						out[name] = ObjectiveSprite{
							NavpointSprite: NavpointSprite{Frame: int(int32(u(x + 0x58))), Width: f(x + 0x10), Height: f(x + 0x14)},
							Z:              int(int32(u(x + 0x0c))),
						}
					}
				}
			}
		}
	}
	if len(out) != 2 {
		return nil, fmt.Errorf("zone meters: %d of 2 radial meters found", len(out))
	}
	return out, nil
}

// ObjectiveObject is an object the waypoint rides: its `weap`, that object's own navpoint
// vertical offset (`item/object/navpoint vertical offset`, root +0xec; scaled by
// NavpointOffsetScale, up) and the parcel script's position offset (world units, up).
type ObjectiveObject struct {
	ID             string  `json:"id"`
	NavpointOffset float32 `json:"navpointOffset"`
	ScriptOffset   float32 `json:"scriptOffset"`
}

// objectiveObjects are the CTF flag's and the Oddball's `weap` tags.
var objectiveObjects = map[string]uint32{"flag": 0x2a392328, "ball": 0x0017592c}

// weapNavpointOffset is the object's navpoint vertical offset in a `weap` root (Z-15 weap.xml,
// aligned: `libtool tag 0017592c -grep "navpoint vertical"` is -0.25, the flag's 0).
const weapNavpointOffset = 0xec

// readNavpointOffset reads an object tag's navpoint vertical offset.
func readNavpointOffset(tag []byte) (float32, error) {
	w, err := openWeapTag(tag)
	if err != nil {
		return 0, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return 0, err
	}
	ra, rs := w.blockAbs(root)
	if ra < 0 || rs < weapNavpointOffset+4 {
		return 0, fmt.Errorf("object root too short")
	}
	return math.Float32frombits(binary.LittleEndian.Uint32(tag[ra+weapNavpointOffset:])), nil
}

// objectiveFileStems lists the image stems the objective build writes, for the HUD route's allow-list.
func objectiveFileStems() []string {
	var out []string
	for _, s := range objectiveOwnerships {
		out = append(out, "ObjectiveFill-"+s, "ObjectiveOutline-"+s)
	}
	for _, t := range objectiveTypes {
		out = append(out, "ObjectiveGlyph-"+t, "ObjectiveCarrierGlyph-"+t)
	}
	for _, s := range objectiveOwnerships {
		out = append(out, "ObjectiveCarrierFill-"+s, "ObjectiveCarrierOutline-"+s)
	}
	for _, l := range zoneControlPoints {
		out = append(out, "ObjectiveZoneGlyph-"+l)
	}
	out = append(out, "ObjectiveArrow", "ObjectiveZoneMeter-diamond", "ObjectiveZoneMeter-circle")
	sort.Strings(out)
	return out
}

// THE ZONE WAYPOINT (KOTH hill, Strongholds A/B/C): the presentation `mp_control_area` (`nvpt`
// c21396d4, `libtool navpoint mp_control_area`) uses the same template d8bbeda5 as the flag's, so
// its fill, outline, colors, distance and arrow are the ownership states read above. Its state
// group `control_point` sets the glyph's frame of `bitm` ebaaf3b4: koth 13, a 2, b 3, c 4, d 5,
// e 6, f 7 (CONFIRMED, the tag's image timelines).
const zoneNavpoint = 0xc21396d4 // mp_control_area

// zoneControlPoints are the `control_point` states the export reads.
var zoneControlPoints = []string{"koth", "a", "b", "c", "d", "e", "f"}

// zoneNvnmIDs lists the animation groups the zone presentation's control_point timelines name.
func zoneNvnmIDs(presentation []byte) ([]uint32, error) {
	w, err := openWeapTag(presentation)
	if err != nil {
		return nil, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return nil, err
	}
	seen := map[uint32]bool{}
	var out []uint32
	for _, s := range zoneControlPoints {
		tls, _ := navStateTimelines(w, root, announcer.StringID("control_point"), announcer.StringID(s), navImageTimeline)
		for _, t := range tls {
			if !seen[t.group] {
				seen[t.group] = true
				out = append(out, t.group)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

// ReadZoneGlyphs reads the zone waypoint's glyph per control point from its presentation tag: the
// template's glyph (`base`, its size, z-order and color) at the frame each state sets.
func ReadZoneGlyphs(presentation []byte, base ObjectiveSprite, anims map[uint32][]byte) (map[string]ObjectiveSprite, error) {
	w, err := openWeapTag(presentation)
	if err != nil {
		return nil, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return nil, err
	}
	if ra, rs := w.blockAbs(root); ra < 0 || rs < 0x30 || binary.LittleEndian.Uint32(presentation[ra+0x18:]) != objectiveTemplate {
		return nil, fmt.Errorf("zone navpoint: the presentation's template is not %08x", objectiveTemplate)
	}
	out := map[string]ObjectiveSprite{}
	for _, s := range zoneControlPoints {
		tls, ok := navStateTimelines(w, root, announcer.StringID("control_point"), announcer.StringID(s), navImageTimeline)
		if !ok {
			return nil, fmt.Errorf("zone navpoint: no control_point state %s", s)
		}
		g := base
		g.Frame = -1
		for _, tl := range tls {
			a, ok := anims[tl.group]
			if !ok {
				return nil, fmt.Errorf("zone navpoint: animation group %08x not given", tl.group)
			}
			v, isFrame, err := navAnimValue(a, tl.anim)
			if err != nil {
				return nil, fmt.Errorf("zone navpoint: state %s: %w", s, err)
			}
			for _, tg := range tl.targets {
				if isFrame && tg[0] == elObjectiveGlyph && tg[1] == propFrameIndex {
					g.Frame = int(v)
				}
			}
		}
		if g.Frame < 0 {
			return nil, fmt.Errorf("zone navpoint: control point %s sets no glyph frame", s)
		}
		out[s] = g
	}
	return out, nil
}

// navTimeline is one animation timeline of a visual state: the animation it plays and the
// element properties it targets.
type navTimeline struct {
	group, anim uint32
	targets     [][2]uint32 // element or group name, property name
}

// navStateTimelines returns the timelines (color at +0x04, image at +0x2c) of state `state` of
// state group `group` of a navpoint tag; ok false when the tag has no such state.
func navStateTimelines(w weapTag, root int, group, state uint32, field int) ([]navTimeline, bool) {
	tag := w.tag
	u := func(i int) uint32 { return binary.LittleEndian.Uint32(tag[i:]) }
	sg := w.childBlock(root, navStateGroups)
	sa, ss := w.blockAbs(sg)
	for g := 0; sa >= 0 && g*navStateGroupSz < ss; g++ {
		if u(sa+g*navStateGroupSz) != group {
			continue
		}
		vs := w.childBlock(sg, g*navStateGroupSz+4)
		va, vsz := w.blockAbs(vs)
		for v := 0; va >= 0 && v*navStateSize < vsz; v++ {
			if u(va+v*navStateSize) != state {
				continue
			}
			tl := w.childBlock(vs, v*navStateSize+field)
			ta, tsz := w.blockAbs(tl)
			var out []navTimeline
			for k := 0; ta >= 0 && k*navTimelineSize < tsz; k++ {
				x := ta + k*navTimelineSize
				t := navTimeline{group: u(x + navTimelineGrp), anim: u(x + navTimelineAnim)}
				pa, ps := w.blockAbs(w.childBlock(tl, k*navTimelineSize+navTimelineTgts))
				for p := 0; pa >= 0 && p*0xc < ps; p++ {
					t.targets = append(t.targets, [2]uint32{u(pa + p*0xc + 4), u(pa + p*0xc + 8)})
				}
				out = append(out, t)
			}
			return out, true
		}
	}
	return nil, false
}

// navAnimValue reads what animation `anim` of animation group tag `nvnm` sets: its first image
// track's frame (frame true) or its first color track's color name.
func navAnimValue(nvnm []byte, anim uint32) (value uint32, frame bool, err error) {
	w, err := openWeapTag(nvnm)
	if err != nil {
		return 0, false, err
	}
	root, err := w.rootBlock()
	if err != nil {
		return 0, false, err
	}
	ab := w.childBlock(root, nvnmAnimations)
	aa, as := w.blockAbs(ab)
	for k := 0; aa >= 0 && k*animRecordSize < as; k++ {
		if binary.LittleEndian.Uint32(nvnm[aa+k*animRecordSize:]) != anim {
			continue
		}
		if ia, is := w.blockAbs(w.childBlock(ab, k*animRecordSize+animKeyframes)); ia >= 0 && is >= 8 {
			return binary.LittleEndian.Uint32(nvnm[ia+4:]), true, nil
		}
		if ca, cs := w.blockAbs(w.childBlock(ab, k*animRecordSize+nvnmColorTracks)); ca >= 0 && cs >= nvnmTrackSize {
			return binary.LittleEndian.Uint32(nvnm[ca+nvnmTrackValue:]), false, nil
		}
		return 0, false, fmt.Errorf("animation %08x sets nothing read here", anim)
	}
	return 0, false, fmt.Errorf("animation %08x not in its group", anim)
}

// navColorName names a navpoint color: "white", "black", "enemy", "friendly", or its hex id.
func navColorName(id uint32) string {
	switch id {
	case navpointWhite:
		return "white"
	case navpointBlack:
		return "black"
	case announcer.StringID("enemy"):
		return "enemy"
	case announcer.StringID("friendly"):
		return "friendly"
	}
	return fmt.Sprintf("%08x", id)
}

// objectiveNvnmIDs lists every animation group the two tags' timelines name, so the build can
// extract them before the read.
func objectiveNvnmIDs(tags ...[]byte) ([]uint32, error) {
	seen := map[uint32]bool{}
	var out []uint32
	for _, tag := range tags {
		w, err := openWeapTag(tag)
		if err != nil {
			return nil, err
		}
		root, err := w.rootBlock()
		if err != nil {
			return nil, err
		}
		for group, states := range map[uint32][]string{stateOwnership: objectiveOwnerships, stateObjType: objectiveTypes} {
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
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

// ReadObjectiveNavpoint reads the waypoint from the presentation tag, its template and the
// animation groups their timelines name (by id).
func ReadObjectiveNavpoint(presentation, template []byte, anims map[uint32][]byte) (ObjectiveNavpoint, error) {
	var o ObjectiveNavpoint
	tw, err := openWeapTag(template)
	if err != nil {
		return o, err
	}
	troot, err := tw.rootBlock()
	if err != nil {
		return o, err
	}
	pw, err := openWeapTag(presentation)
	if err != nil {
		return o, err
	}
	proot, err := pw.rootBlock()
	if err != nil {
		return o, err
	}
	// The presentation's template is the root's tag reference at +0x10 (Z-15 nvpt.xml), id at +8.
	if ra, rs := pw.blockAbs(proot); ra < 0 || rs < 0x30 || binary.LittleEndian.Uint32(presentation[ra+0x18:]) != objectiveTemplate {
		return o, fmt.Errorf("objective navpoint: the presentation's template is not %08x", objectiveTemplate)
	}
	t := template
	u := func(i int) uint32 { return binary.LittleEndian.Uint32(t[i:]) }
	f := func(i int) float32 { return math.Float32frombits(u(i)) }

	// The template's elements.
	base := map[uint32]ObjectiveSprite{}
	groups := tw.childBlock(troot, 0x44)
	ga, gs := tw.blockAbs(groups)
	if ga < 0 || gs%navGroupSize != 0 {
		return o, fmt.Errorf("objective navpoint: unexpected element groups")
	}
	for g := 0; g*navGroupSize < gs; g++ {
		ia, is := tw.blockAbs(tw.childBlock(groups, g*navGroupSize+navGroupImages))
		for _, name := range []uint32{elObjectiveFill, elObjectiveOutline, elObjectiveGlyph} {
			if x, ok := navElement(t, ia, is, navElementSize, name); ia >= 0 && ok {
				base[name] = ObjectiveSprite{
					NavpointSprite: NavpointSprite{Frame: int(int32(u(x + 0x58))), Width: f(x + 0x10), Height: f(x + 0x14)},
					Z:              int(int32(u(x + 0x0c))),
				}
				want := uint32(objectiveShapes)
				if name == elObjectiveGlyph {
					want = objectiveGlyphSheet
				}
				if u(x+0x44) != want {
					return o, fmt.Errorf("objective navpoint: element %08x shows bitmap %08x, want %08x", name, u(x+0x44), want)
				}
			}
		}
		ra, rs := tw.blockAbs(tw.childBlock(groups, g*navGroupSize+navGroupRotated))
		if x, ok := navElement(t, ra, rs, navRotatedSize, elObjectiveArrow); ra >= 0 && ok && u(x+0x44) == objectiveArrowSprite {
			o.Arrow = ObjectiveSprite{NavpointSprite: NavpointSprite{Frame: int(int32(u(x + 0x58))), Width: f(x + 0x10), Height: f(x + 0x14)}, Color: navColorName(u(x + 0x18))}
			o.ArrowOffset = f(x + 0x5c)
		}
		na, ns := tw.blockAbs(tw.childBlock(groups, g*navGroupSize+0x44))
		if x, ok := navElement(t, na, ns, navElementSize, elObjectiveDistance); na >= 0 && ok {
			if u(x+navTextFontOffset) != navFontDistance {
				return o, fmt.Errorf("objective navpoint: distance font %08x", u(x+navTextFontOffset))
			}
			o.DistanceOffsetY = f(ga + g*navGroupSize + 0x10)
			o.DistanceSize = u(x + 0x44)
			o.DistanceFont = "Normative Pro Bold Italic"
		}
	}
	if len(base) != 3 || o.Arrow.Width == 0 || o.DistanceSize == 0 {
		return o, fmt.Errorf("objective navpoint: %d of 3 images, arrow %v, distance %d", len(base), o.Arrow.Width != 0, o.DistanceSize)
	}

	// resolve plays one timeline: its animation's value, from its group's tag.
	resolve := func(tl navTimeline) (uint32, bool, error) {
		a, ok := anims[tl.group]
		if !ok {
			return 0, false, fmt.Errorf("animation group %08x not given", tl.group)
		}
		return navAnimValue(a, tl.anim)
	}
	// apply reads every image and color timeline of one state onto the sprites they target.
	apply := func(w weapTag, root int, group uint32, state string, sprites map[uint32]*ObjectiveSprite, distance *string) error {
		found := false
		for _, field := range []int{navImageTimeline, navStateColorTL} {
			tls, ok := navStateTimelines(w, root, group, announcer.StringID(state), field)
			found = found || ok
			for _, tl := range tls {
				v, isFrame, err := resolve(tl)
				if err != nil {
					return fmt.Errorf("state %s: %w", state, err)
				}
				for _, tg := range tl.targets {
					if tg[0] == elObjectiveDistance && tg[1] == propColor && !isFrame && distance != nil {
						*distance = navColorName(v)
					}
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

	o.States = map[string]ObjectiveOwnership{}
	glyphColor := ""
	for _, s := range objectiveOwnerships {
		fill, outline, glyph := base[elObjectiveFill], base[elObjectiveOutline], base[elObjectiveGlyph]
		var dist string
		sprites := map[uint32]*ObjectiveSprite{elObjectiveFill: &fill, elObjectiveOutline: &outline, elObjectiveGlyph: &glyph}
		if err := apply(tw, troot, stateOwnership, s, sprites, &dist); err != nil {
			return o, fmt.Errorf("objective navpoint: %w", err)
		}
		if fill.Color == "" || outline.Color == "" || dist == "" {
			return o, fmt.Errorf("objective navpoint: state %s leaves a color unset", s)
		}
		if glyphColor == "" {
			glyphColor = glyph.Color
		} else if glyph.Color != glyphColor {
			return o, fmt.Errorf("objective navpoint: the glyph's color changes with ownership (%s, %s)", glyphColor, glyph.Color)
		}
		o.States[s] = ObjectiveOwnership{Fill: fill, Outline: outline, DistanceColor: dist}
	}
	o.Glyphs = map[string]ObjectiveSprite{}
	for _, typ := range objectiveTypes {
		glyph := base[elObjectiveGlyph]
		glyph.Color = glyphColor
		if err := apply(pw, proot, stateObjType, typ, map[uint32]*ObjectiveSprite{elObjectiveGlyph: &glyph}, nil); err != nil {
			return o, fmt.Errorf("objective navpoint: %w", err)
		}
		if glyph.Frame == base[elObjectiveGlyph].Frame {
			return o, fmt.Errorf("objective navpoint: object type %s sets no glyph frame", typ)
		}
		o.Glyphs[typ] = glyph
	}
	return o, nil
}

// buildObjectiveNavpoint reads the waypoint, writes each image as a PNG in the HUD set and
// objective-navpoint.json beside them. It returns the files written and their bytes.
func buildObjectiveNavpoint(ix *tagIndex, out string) (int, int, error) {
	get := func(id uint32) ([]byte, error) {
		ref, ok := pickRef(ix.byID[id])
		if !ok {
			return nil, fmt.Errorf("objective navpoint: tag %08x not found", id)
		}
		return ix.extract(ref)
	}
	pres, err := get(objectiveNavpoint)
	if err != nil {
		return 0, 0, err
	}
	tmpl, err := get(objectiveTemplate)
	if err != nil {
		return 0, 0, err
	}
	ids, err := objectiveNvnmIDs(pres, tmpl)
	if err != nil {
		return 0, 0, err
	}
	anims := map[uint32][]byte{}
	for _, id := range ids {
		if anims[id], err = get(id); err != nil {
			return 0, 0, err
		}
	}
	o, err := ReadObjectiveNavpoint(pres, tmpl, anims)
	if err != nil {
		return 0, 0, err
	}
	files, bytes := 0, 0
	write := func(bitmap uint32, s *ObjectiveSprite, file string) error {
		r, ok := pickRef(ix.byID[bitmap])
		if !ok {
			return fmt.Errorf("objective bitmap %08x not found", bitmap)
		}
		m, err := ix.open(r.Module)
		if err != nil {
			return err
		}
		fe, ok := ix.byEntry[r.Module][r.Entry]
		if !ok {
			return fmt.Errorf("objective bitmap %08x: entry %d out of range", bitmap, r.Entry)
		}
		src, err := decodeBitmapLayer(m, fe, s.Frame)
		if err != nil {
			return fmt.Errorf("objective bitmap %08x frame %d: %w", bitmap, s.Frame, err)
		}
		s.File = file
		n, by, err := writeHudFile(out, file, fitDown(src, 128))
		files += n
		bytes += by
		return err
	}
	for _, s := range objectiveOwnerships {
		st := o.States[s]
		if err := write(objectiveShapes, &st.Fill, "ObjectiveFill-"+s+".png"); err != nil {
			return 0, 0, err
		}
		if err := write(objectiveShapes, &st.Outline, "ObjectiveOutline-"+s+".png"); err != nil {
			return 0, 0, err
		}
		o.States[s] = st
	}
	for _, typ := range objectiveTypes {
		g := o.Glyphs[typ]
		if err := write(objectiveGlyphSheet, &g, "ObjectiveGlyph-"+typ+".png"); err != nil {
			return 0, 0, err
		}
		o.Glyphs[typ] = g
	}
	if err := write(objectiveArrowSprite, &o.Arrow, "ObjectiveArrow.png"); err != nil {
		return 0, 0, err
	}
	o.Objects = map[string]ObjectiveObject{}
	for typ, id := range objectiveObjects {
		tag, err := get(id)
		if err != nil {
			return 0, 0, err
		}
		off, err := readNavpointOffset(tag)
		if err != nil {
			return 0, 0, fmt.Errorf("objective object %08x: %w", id, err)
		}
		o.Objects[typ] = ObjectiveObject{ID: fmt.Sprintf("%08x", id), NavpointOffset: off, ScriptOffset: objectiveScriptOffsets[typ]}
	}
	o.NavpointOffsetScale = navpointOffsetScale
	// The carrier's navpoint, from the player navpoint template; the ring is drawn from the
	// outline's file (the same timeline sets both).
	ptmpl, err := get(playerNavpointTemplate)
	if err != nil {
		return 0, 0, err
	}
	cids, err := carrierNvnmIDs(ptmpl)
	if err != nil {
		return 0, 0, err
	}
	canims := map[uint32][]byte{}
	for _, id := range cids {
		if canims[id], err = get(id); err != nil {
			return 0, 0, err
		}
	}
	carrier, err := ReadObjectiveCarrier(ptmpl, canims)
	if err != nil {
		return 0, 0, err
	}
	for _, s := range objectiveOwnerships {
		st := carrier.States[s]
		if st.Ring.Frame != st.Outline.Frame {
			return 0, 0, fmt.Errorf("carrier navpoint: state %s ring frame %d is not the outline's %d", s, st.Ring.Frame, st.Outline.Frame)
		}
		if err := write(objectiveShapes, &st.Fill, "ObjectiveCarrierFill-"+s+".png"); err != nil {
			return 0, 0, err
		}
		if err := write(objectiveShapes, &st.Outline, "ObjectiveCarrierOutline-"+s+".png"); err != nil {
			return 0, 0, err
		}
		st.Ring.File = st.Outline.File
		carrier.States[s] = st
	}
	for _, typ := range objectiveTypes {
		g := carrier.Glyphs[typ]
		if err := write(objectiveArrowSprite, &g, "ObjectiveCarrierGlyph-"+typ+".png"); err != nil {
			return 0, 0, err
		}
		carrier.Glyphs[typ] = g
	}
	o.Carrier = &carrier
	// The zone waypoint's glyphs, from `mp_control_area`.
	zpres, err := get(zoneNavpoint)
	if err != nil {
		return 0, 0, err
	}
	zids, err := zoneNvnmIDs(zpres)
	if err != nil {
		return 0, 0, err
	}
	zanims := map[uint32][]byte{}
	for _, id := range zids {
		if zanims[id], err = get(id); err != nil {
			return 0, 0, err
		}
	}
	zbase := o.Glyphs[objectiveTypes[0]]
	zbase.File = ""
	zg, err := ReadZoneGlyphs(zpres, zbase, zanims)
	if err != nil {
		return 0, 0, err
	}
	for _, l := range zoneControlPoints {
		g := zg[l]
		if err := write(objectiveGlyphSheet, &g, "ObjectiveZoneGlyph-"+l+".png"); err != nil {
			return 0, 0, err
		}
		zg[l] = g
	}
	o.ZoneGlyphs = zg
	// The zone's progress ring (the radial meters), one image per meter, full size: the shader
	// reads its sweep from the image, so it is not fitted down.
	meters, err := ReadZoneMeters(tmpl)
	if err != nil {
		return 0, 0, err
	}
	o.ZoneMeters = map[string]ObjectiveSprite{}
	for name, bmp := range map[uint32]uint32{elZoneMeterDiamond: zoneMeterDiamond, elZoneMeterCircle: zoneMeterCircle} {
		m := meters[name]
		file := "ObjectiveZoneMeter-circle.png"
		if name == elZoneMeterDiamond {
			file = "ObjectiveZoneMeter-diamond.png"
		}
		if err := write(bmp, &m, file); err != nil {
			return 0, 0, err
		}
		for _, own := range zoneMeterOwnership[name] {
			o.ZoneMeters[own] = m
		}
	}
	// The palette's value of the fixed colors; "enemy" and "friendly" are the view's team colors.
	o.Colors = map[string]string{}
	if ref, ok := pickRef(ix.byID[navpointColorTable]); ok {
		if tag, err := ix.extract(ref); err == nil {
			if cs, err := readCureColors(tag); err == nil {
				for name, id := range map[string]uint32{"white": navpointWhite, "black": navpointBlack} {
					if v, ok := cs[id]; ok {
						o.Colors[name] = v
					}
				}
			}
		}
	}
	raw, err := json.Marshal(o)
	if err != nil {
		return 0, 0, err
	}
	if err := os.WriteFile(filepath.Join(out, objectiveNavpointFile), append(raw, '\n'), 0o600); err != nil {
		return 0, 0, err
	}
	return files + 1, bytes + len(raw) + 1, nil
}

// objectiveNavpointFile is the waypoint's JSON in the HUD set.
const objectiveNavpointFile = "objective-navpoint.json"
