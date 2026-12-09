package mapvar

// LOCAL-CHANGE (infinite-theater-3d): new file, the light object's per-object bag readers
// (the fields himap.LumieresForge converts to placed lights).
//
// LOCAL-CHANGE (infinite-theater-3d, onyx, 2026-12-04): the readers follow the game's own light
// properties (the light bag constants in mapvar.go): distances raw in world units (no x10, which
// matched the Forge panel's display), and an absent field holds its registered default.

// HasLightBag reports whether the object's per-object bag (#8.18[0]) carries the light fields.
func (o Object) HasLightBag() bool {
	_, brightness := o.lightBagField(lightBagBrightness)
	_, rng := o.lightBagField(lightBagFarAttenuation)
	return brightness || rng || o.LightRays != nil
}

// LightBrightness is the bag's "Brightness" (.2 m_intensity), absent when the bag has none.
func (o Object) LightBrightness() *float64 {
	if f, ok := o.lightBagField(lightBagBrightness); ok {
		v := f.Float
		return &v
	}
	return nil
}

// LightRange is the far window's end, "Light Range" (.20 m_farAttenuation), raw world units,
// default 10.
func (o Object) LightRange() float64 {
	return bagNumber(o.lightBag(), lightBagFarAttenuation, LightDefaultFarAttenuation)
}

// LOCAL-CHANGE (infinite-theater-3d, onyx fix/placed-lights, 2026-12-05): the windows follow the
// game's light record (CONFIRMED, Library forge-light-bag.md "The light record, field by field",
// mapextractor.ForgeLightSource): the far window runs from .19 m_nearAttenuation (F0, record
// +0xBC) to .20 (F1, +0x40), the begin window from .39 m_nearAttenuationBegin (N0, +0x44) to .40
// m_farAttenuationBegin (N1, +0xE8). Until then .19 was read as the begin window's end and .40 as
// the far window's start (the names suggest it; the game's fill does not).

// LightFarAttenuationBegin is the begin window's END N1 (.40 m_farAttenuationBegin, record +0xE8),
// raw world units, default 0.
func (o Object) LightFarAttenuationBegin() float64 {
	return bagNumber(o.lightBag(), lightBagFarAttenuationBegin, LightDefaultFarAttenuationBegin)
}

// LightNearAttenuation is .39 m_nearAttenuationBegin (the begin window's START N0, record +0x44,
// default 0) and .19 m_nearAttenuation (the panel's "Source Size": the FAR window's START F0, record
// +0xBC, default 0.1), raw world units.
func (o Object) LightNearAttenuation() (begin, end float64) {
	b := o.lightBag()
	return bagNumber(b, lightBagNearAttenuationBegin, LightDefaultNearAttenuationBegin),
		bagNumber(b, lightBagNearAttenuation, LightDefaultNearAttenuation)
}

// LightIsPoint (LOCAL-CHANGE, onyx fix/placed-lights) is .0 m_lightType == 0, a Point light; the
// registered default (absent) is 1, a Spot (CONFIRMED, 0x140145dc9; the Forge branch 0x1422b9167
// runs every non-zero type as a Spot).
func (o Object) LightIsPoint() bool {
	f, ok := o.lightBagField(lightBagType)
	if !ok {
		return false
	}
	return f.Float == 0 && f.Int == 0 && f.Uint == 0
}

// LightMinRoughness (LOCAL-CHANGE, onyx fix/placed-lights) is .38 m_minRoughness raw, default 0
// (the light update clamps it to [0.05, 1], CONFIRMED 0x1407095de).
func (o Object) LightMinRoughness() float64 {
	return bagNumber(o.lightBag(), lightBagMinRoughness, 0)
}

// LightFogIntensity is the bag's "Fog Intensity" (.41 m_fogIntensity), default 1.
func (o Object) LightFogIntensity() float64 {
	return bagNumber(o.lightBag(), lightBagFogIntensity, LightDefaultFogIntensity)
}

// LightCone is the spot's inner and outer cone angles in degrees (.17 m_innerConeAngle, default
// 0; .18 m_outerConeAngle, default 60). CONFIRMED against Solitude's rays-1 (object 1475): the bag
// stores .18 = 90 where the panel prints "Outer Cone Angle 90.00".
func (o Object) LightCone() (inner, outer float64) {
	b := o.lightBag()
	return bagNumber(b, lightBagInnerCone, LightDefaultInnerCone), bagNumber(b, lightBagOuterCone, LightDefaultOuterCone)
}

// LightActive is .27 m_isActive, default on. A stored false switches the light off: INFERRED to be
// the panel's "Enable Parent Light Off", under which the game draws the object's ray cone but the
// light emits nothing (Solitude's rays-1 and rays-2).
func (o Object) LightActive() bool {
	return bagBool(o.lightBag(), lightBagIsActive, true)
}

// LightShadows is .21 m_staticShadows (default on) and .22 m_dynamicShadows (default off).
func (o Object) LightShadows() (static, dynamic bool) {
	b := o.lightBag()
	return bagBool(b, lightBagStaticShadows, true), bagBool(b, lightBagDynamicShadows, false)
}

// LightShadowStart is .23 m_shadowStart (the panel's "Shadow Start Distance"), world units,
// default 0 (registration 0x140146a80).
func (o Object) LightShadowStart() float64 {
	return bagNumber(o.lightBag(), lightBagShadowStart, 0)
}

// LightOBB (LOCAL-CHANGE (infinite-theater-3d, onyx)) is a Forge light's box (the panel's OBB
// section). Its bag fields: .30 m_obbCenterOffset, .31 m_obbSize, .43 m_obbYawPitchRoll (vectors
// the serializer 0x14330d058 always writes through 0x14334d17c) and .32 m_obbScaleWithAttenuation
// (bool, default on, registration 0x1401462f0), paired with their names by the serializer's
// property descriptors (0x1449e00a0 .30, 0x1449e0160 .31, 0x1449e0220 .32, 0x1449e0a60 .43).
//
// THE BOX IS THE OBJECT'S FORGE SHAPE (CONFIRMED 2026-12-05 against two panels): a light whose
// OBB is enabled carries a box shape at #8.0[0].0 (shape.go: family 3, S5 width, S6 depth, S7
// above and S8 below the center, 16.16 fixed point), and the box is that shape around the light
// position plus .30. Light 51 (object 529): S5/S6/S7/S8 = 7.91 / 11.581 / 6.512 / 6.512 and .30 =
// (1.545, -0.7295, -9.892) give X -2.41..5.50, Y -6.52..5.061, Z -16.404..-3.38, the panel's
// Lower/Upper X -24.10 / 55.00, Y -65.20 / 50.61, Bottom -164.04, Top -33.80 / 10. Light 155
// (object 1026): 7.951 / 7.5 / 2.65 / 2.65 is its panel Size 79.51 x 75.00 x 53.00 / 10. "Enable
// OBB" is the shape's presence: the bag has no bool for it, and the lights with the panel's OBB
// off (1027, 1475) carry no shape. .31 holds a range-tracking size on the 97 Solitude lights
// without a shape and is empty on the 9 with one (INFERRED: the editor's size while the box is
// off).
//
// FRAME, INFERRED: world axes (rotated by .43, zero on every Solitude light). Light 155's box in
// world axes holds all 7 of its room's other fixtures (lights 93-99); in the light's own frame
// it holds 1 of them.
type LightOBB struct {
	// Min, Max: the box's corners relative to the light's position, world axes, world units.
	Min, Max [3]float64
	// CenterOffset is .30; YawPitchRoll is .43 (degrees, INFERRED; zero on Solitude).
	CenterOffset, YawPitchRoll [3]float64
	ScaleWithAttenuation       bool
}

// LightBox returns the light's box, ok=false when its OBB is off (the object carries no box
// shape).
func (o Object) LightBox() (LightOBB, bool) {
	r := o.ShapeRaw
	if r == nil || r.Family != shapeCodeBox {
		return LightOBB{}, false
	}
	b := o.lightBag()
	center, _ := bagVec3(b, lightBagObbCenterOffset)
	ypr, _ := bagVec3(b, lightBagObbYawPitchRoll)
	hx, hy := float64(r.S5)/fixedPointDivisor/2, float64(r.S6)/fixedPointDivisor/2
	up, down := float64(r.S7)/fixedPointDivisor, float64(r.S8)/fixedPointDivisor
	return LightOBB{
		Min:          [3]float64{center[0] - hx, center[1] - hy, center[2] - down},
		Max:          [3]float64{center[0] + hx, center[1] + hy, center[2] + up},
		CenterOffset: center, YawPitchRoll: ypr,
		ScaleWithAttenuation: bagBool(b, lightBagObbScaleWithAttenuation, true),
	}, true
}

// LightGobo is the bag's gobo choice (.11, a StringId: 0xc55779fd "Craig"), 0 without one. It
// names an entry of forg 0x51's "forge gobo definitions" (himap.CatalogueGobosForge). INFERRED
// m_goboStringID: the serializer writes .11 through the StringId writer 0x140e27314 without a
// descriptor, and light 155 ("Gobo Type Craig" on its panel) stores 0xc55779fd there.
func (o Object) LightGobo() uint32 {
	f, ok := o.lightBagField(lightBagGobo)
	if !ok {
		return 0
	}
	if v, ok := f.Field(0); ok {
		return uint32(v.Int)
	}
	return 0
}

// LightColor is the bag's color: field 1, a direct uint32, an index into the palette field 28
// names, the sun color's selector scheme (SunColorOverrideOn 1: `objects`, the object palette,
// forge_materials.json "colors"; SunColorLightingPalette 2, or no field 28: `lighting`, Forge's
// lighting palette forg 00000051). ok=false without that palette or an index. CONFIRMED
// (infinite-library docs/research/vacancy-light-flags.md, bedc947): Solitude's rays-1 (object
// 1475) is .28=2 and stores 73, the blue its panel shows; Vacancy's 4 orange and 1 white lights
// are .28=2, its 14 lights we drew magenta are .28=1, whose object palette colors (tan, peach,
// orange-red) are the warm light the live footage shows.
//
// A light bag without field 1 is white, whatever field 28 holds: INFERRED, not measured
// (infinite-library docs/research/vacancy-light-default-palette.md, c4bed68). Index 0 is red in
// the lighting palette and white in the object one, so "index 0" cannot be the rule; an absent
// selector means no lookup, as for the Sunlight color override; and an uncolored cone is already
// drawn white (himap.ConesDesLumieresForge). Vacancy's 8 lights without one drew black before.
func (o Object) LightColor(objects, lighting [][3]float64) ([3]float64, bool) {
	f, ok := o.lightBagField(lightBagColorIndex)
	if !ok {
		if o.HasLightBag() {
			return [3]float64{1, 1, 1}, true
		}
		return [3]float64{}, false
	}
	palette := lighting
	if s, ok := o.lightBagField(lightBagPalette); ok && int64(s.Uint)+s.Int == SunColorOverrideOn {
		palette = objects
	}
	i := int(f.Uint)
	if i < 0 || i >= len(palette) {
		return [3]float64{}, false
	}
	return palette[i], true
}

// LightColorIndex (LOCAL-CHANGE (infinite-theater-3d, onyx)) is the bag's raw color pick: the
// index (.1) and the palette selector (.28, 0 when absent: the lighting palette), for censuses;
// ok=false without a .1.
func (o Object) LightColorIndex() (index uint32, palette int64, ok bool) {
	f, ok := o.lightBagField(lightBagColorIndex)
	if !ok {
		return 0, 0, false
	}
	if s, ok := o.lightBagField(lightBagPalette); ok {
		palette = int64(s.Uint) + s.Int
	}
	return uint32(f.Uint), palette, true
}

// lightBag is the object's per-object property bag (#8.18[0]), a zero Value without one.
func (o Object) lightBag() Value {
	if o.lightBagValue == nil {
		return Value{}
	}
	return *o.lightBagValue
}

func (o Object) lightBagField(id uint16) (Value, bool) {
	if f, ok := o.lightBag().Field(id); ok {
		return f, true
	}
	return Value{}, false
}

// bagVec3 reads a vector bag field (a struct of three floats, ids 0..2, each absent at 0), ok=false
// when the field is absent.
func bagVec3(b Value, id uint16) ([3]float64, bool) {
	f, ok := b.Field(id)
	if !ok {
		return [3]float64{}, false
	}
	var v [3]float64
	for i := range v {
		v[i] = bagNumber(f, uint16(i), 0)
	}
	return v, true
}

// bagNumber reads a numeric bag field whatever its Bond type (a float, or a direct signed or
// unsigned integer such as the u8 cone angles; the decoder sets only the one its type uses), def
// when the field is absent.
func bagNumber(b Value, id uint16, def float64) float64 {
	f, ok := b.Field(id)
	if !ok {
		return def
	}
	switch {
	case f.Float != 0:
		return f.Float
	case f.Int != 0:
		return float64(f.Int)
	default:
		return float64(f.Uint)
	}
}

// bagBool reads a bool bag field (the decoder puts a bool in Uint), def when the field is absent.
func bagBool(b Value, id uint16, def bool) bool {
	f, ok := b.Field(id)
	if !ok {
		return def
	}
	return f.Uint != 0 || f.Int != 0
}
