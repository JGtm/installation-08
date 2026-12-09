// LOCAL-CHANGE (infinite-theater-3d): ported from infinite-library 2cb0850.
package library

// The cheap light (`gldf`): the effect part that lights its surroundings, unshadowed, from its
// part's location. Read down to the numbers the object view lights the scene with.
//
// LAYOUT (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/gldf.xml, cited and
// transcribed field by field in mapextractor's himap/gldf.go, whose census walks every `gldf` of the
// installation against it: 918 tags, root 0xd8, three data references at the three mapping fields,
// no unknowns). Offsets in the root:
//
//	+0x10 version u8 (6 on every tag), +0x11 flags u8 (bit 0 "use color override as tint"),
//	+0x12 color override mode u8 (None, Color Override 1, Color Override 2, Team Color, DWS Sun
//	Color), then three functions of 0x28 bytes at +0x14 color, +0x3c intensity, +0x64 far
//	attenuation, each: +0x00 input variable u8 (Time/Age, Effect Scale A, Effect Scale B), +0x04
//	range variable StringID, +0x08 output modifier u16 (none, plus, times), +0x0c output modifier
//	input StringID, +0x10 the mapping function's data reference (effect_functions.go reads its
//	bytes); then f32s +0x8c falloff begin ratio, +0x90 near fade distance, +0x94/+0x98 camera
//	distance fade start/end, +0x9c diffuse scalar, +0xa0 specular scalar, +0xa4 fog intensity,
//	+0xa8 particle intensity, +0xac minimum roughness, +0xb0 intensity balancing, +0xb4 area light
//	radius; +0xb8 light group tag reference (null on all 918).
//
// A color function's header holds its colors (effect_functions.go): byte 2 the color count, ARGB
// words at +0x04, +0x08, +0x0c, +0x10 (sRGB bytes). Which slots a count uses (ColorSlots): one
// color slot 0, two colors slots 0 and 3, three slots 0, 1 and 3, four all four. Read from the
// tags, not from a definition: Installation 08 measured the two-color case on Streets' FREE sign
// (third_party/map-images/himap emissif_fonctions.go couleurs) and the three-color case on its pad
// materials (objectGlow3d.ts colorMapping: slot 2 unset, alpha 0); on the Generic Skull's light
// 428fffac (three colors) slot 2 is 0x00000000 and slots 0, 1, 3 are opaque, and on 1bd5f740's
// fdb1b0ab (two colors) slot 2 is 0x00000000 too. TestCensusCheapLights tallies the alpha of every
// slot over all 848 lights: slot 3 opaque on 252 of 264 two-color lights, slot 2 zero on 38 of 39
// three-color lights, all four opaque on both four-color lights.
//
// How the engine draws one (DXC listings of the deferred light pass, research only, under
// %TEMP%\infinite-library-dxc\lights, never the repo; docs/SOLVED.md "Effect lights"): each light
// is a LightParameters record (cbPointLightParameters, 256 lights, 192 bytes each: position, color,
// diffuseScalar, specularScalar, beginAttenuationScale/Offset, farAttenuationStart/End/Scale/
// Offset, fogIntensity, particleIntensity, ...). The record has no intensity member, so the
// INFERRED: intensity reaches the pass inside the color (or a scalar).

import (
	"encoding/binary"
	"fmt"
)

// GroupCheapLight is the group of a cheap light.
const GroupCheapLight = "gldf"

// Layout of a cheap light (see the header).
const (
	gldfRootSize        = 0xd8
	gldfOffVersion      = 0x10
	gldfOffFlags        = 0x11
	gldfOffOverride     = 0x12
	gldfOffColor        = 0x14
	gldfOffIntensity    = 0x3c
	gldfOffRadius       = 0x64
	gldfFnOffInput      = 0x00
	gldfFnOffRange      = 0x04
	gldfFnOffModifier   = 0x08
	gldfFnOffModInput   = 0x0c
	gldfFnOffData       = 0x10
	gldfOffFalloff      = 0x8c
	gldfOffNearFade     = 0x90
	gldfOffCamFadeStart = 0x94
	gldfOffCamFadeEnd   = 0x98
	gldfOffDiffuse      = 0x9c
	gldfOffSpecular     = 0xa0
	gldfOffFog          = 0xa4
	gldfOffParticle     = 0xa8
	gldfOffRoughness    = 0xac
	gldfOffBalancing    = 0xb0
	gldfOffAreaRadius   = 0xb4
	// GldfFlagTint: the root flag "use color override as tint" (the override multiplies the color
	// instead of replacing it).
	GldfFlagTint = 1 << 0
)

// Color override modes of a cheap light (the root's enum, in definition order).
const (
	LightOverrideNone = iota
	LightOverrideColor1
	LightOverrideColor2
	LightOverrideTeam
	LightOverrideSun
)

// Inputs of a cheap light's function (its "Input Variable" enum, in definition order).
const (
	LightInputAge = iota
	LightInputScaleA
	LightInputScaleB
)

// LightFunction is one of a cheap light's three functions: its input (LightInput*), the range
// variable and output modifier input (StringIDs, 0 for none), the output modifier (0 none, 1 plus,
// 2 times) and the decoded mapping function. A color function carries its colors (linear RGB, in
// input order); its Min and Max are 0 and 1 (its header words are colors, not an output range).
type LightFunction struct {
	Input         int             `json:"input"`
	RangeVariable uint32          `json:"rangeVariable,omitempty"`
	Modifier      int             `json:"modifier,omitempty"`
	ModifierInput uint32          `json:"modifierInput,omitempty"`
	Function      MappingFunction `json:"function"`
	Colors        [][3]float32    `json:"colors,omitempty"`
}

// CheapLight is a decoded `gldf` (see the header); distances are game units.
type CheapLight struct {
	ID       uint32 `json:"-"`
	Version  int    `json:"version"`
	Flags    int    `json:"flags"`
	Override int    `json:"override"`
	// Color, Intensity and Radius: the color, intensity and far attenuation functions.
	Color     LightFunction `json:"color"`
	Intensity LightFunction `json:"intensity"`
	Radius    LightFunction `json:"radius"`
	// FalloffBegin is the "Falloff Begin Ratio", NearFade the "near fade distance", CameraFade the
	// camera distance fade start and end.
	FalloffBegin       float32    `json:"falloffBegin"`
	NearFade           float32    `json:"nearFade"`
	CameraFade         [2]float32 `json:"cameraFade"`
	Diffuse            float32    `json:"diffuse"`
	Specular           float32    `json:"specular"`
	Fog                float32    `json:"fog"`
	Particle           float32    `json:"particle"`
	MinRoughness       float32    `json:"minRoughness"`
	IntensityBalancing float32    `json:"intensityBalancing"`
	AreaRadius         float32    `json:"areaRadius"`
}

// ColorSlots returns the header slots (0 to 3) a color function of `count` colors uses, in input
// order; nil for a count of 0 or more than four (see the header).
func ColorSlots(count int) []int {
	switch count {
	case 1:
		return []int{0}
	case 2:
		return []int{0, 3}
	case 3:
		return []int{0, 1, 3}
	case 4:
		return []int{0, 1, 2, 3}
	}
	return nil
}

// colorStops reads the colors of a color function's bytes b (linear RGB, ColorSlots order).
func colorStops(b []byte) [][3]float32 {
	if len(b) < fnHeaderSize {
		return nil
	}
	var out [][3]float32
	for _, s := range ColorSlots(int(b[fnOffColors])) {
		w := binary.LittleEndian.Uint32(b[fnOffMin+4*s:])
		out = append(out, [3]float32{srgbToLinear(uint8(w >> 16)), srgbToLinear(uint8(w >> 8)), srgbToLinear(uint8(w))})
	}
	return out
}

// ReadCheapLight reads the decompressed `gldf` tag `tag` (GlobalID id).
func ReadCheapLight(id uint32, tag []byte) (*CheapLight, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: cheap light %08x: %w", id, err)
	}
	root, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: cheap light %08x: %w", id, err)
	}
	rb := n.bytes(root)
	if len(rb) != gldfRootSize {
		return nil, fmt.Errorf("library: cheap light %08x: root of %d bytes, %d measured", id, len(rb), gldfRootSize)
	}
	data := n.dataFields(root)
	fn := func(o int, color bool) (LightFunction, error) {
		b, ok := data[o+gldfFnOffData]
		if !ok {
			return LightFunction{}, fmt.Errorf("no data at +%#x", o+gldfFnOffData)
		}
		f, err := DecodeMappingFunction(nil, b)
		if err != nil {
			return LightFunction{}, err
		}
		lf := LightFunction{Input: int(rb[o+gldfFnOffInput]), RangeVariable: uint32(u32(rb, o+gldfFnOffRange)),
			Modifier: int(u16(rb, o+gldfFnOffModifier)), ModifierInput: uint32(u32(rb, o+gldfFnOffModInput)), Function: f}
		if color {
			lf.Function.Min, lf.Function.Max, lf.Function.Color = 0, 1, nil
			lf.Colors = colorStops(b)
		}
		return lf, nil
	}
	out := &CheapLight{ID: id, Version: int(rb[gldfOffVersion]), Flags: int(rb[gldfOffFlags]), Override: int(rb[gldfOffOverride]),
		FalloffBegin: finite(f32At(rb, gldfOffFalloff)), NearFade: finite(f32At(rb, gldfOffNearFade)),
		CameraFade: [2]float32{finite(f32At(rb, gldfOffCamFadeStart)), finite(f32At(rb, gldfOffCamFadeEnd))},
		Diffuse:    finite(f32At(rb, gldfOffDiffuse)), Specular: finite(f32At(rb, gldfOffSpecular)),
		Fog: finite(f32At(rb, gldfOffFog)), Particle: finite(f32At(rb, gldfOffParticle)),
		MinRoughness: finite(f32At(rb, gldfOffRoughness)), IntensityBalancing: finite(f32At(rb, gldfOffBalancing)),
		AreaRadius: finite(f32At(rb, gldfOffAreaRadius))}
	for _, f := range []struct {
		name  string
		off   int
		color bool
		dst   *LightFunction
	}{{"color", gldfOffColor, true, &out.Color}, {"intensity", gldfOffIntensity, false, &out.Intensity},
		{"far attenuation", gldfOffRadius, false, &out.Radius}} {
		lf, err := fn(f.off, f.color)
		if err != nil {
			return nil, fmt.Errorf("library: cheap light %08x %s: %w", id, f.name, err)
		}
		*f.dst = lf
	}
	return out, nil
}

// CheapLight reads the cheap light `id`.
func (gm *Game) CheapLight(id uint32) (*CheapLight, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupCheapLight {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, GroupCheapLight)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: cheap light %08x: %w", id, err)
	}
	return ReadCheapLight(id, tag)
}
