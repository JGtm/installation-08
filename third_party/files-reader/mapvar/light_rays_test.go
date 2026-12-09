// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

import (
	"math"
	"testing"
)

// TestReadLightRays (LOCAL-CHANGE (infinite-theater-3d)) checks the god-ray cone read from a
// light's per-object bag (#8.18[0]): the width (.15 m_lightConeWidth) and length (.16
// m_lightConeHeight) raw, in the world units the positions are in (until 2026-12-04 they were
// multiplied by 10 to match the Forge panel, which prints distances at 10x: rays-1's stored 3.8 /
// 25 print 38 / 250), the intensity, and the cone choice (a `licn` id); nil without a bag, an
// empty list or a cone.
func TestReadLightRays(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }

	// rays-1 of Solitude 9531540e (object 1475): width 3.8, length 25, intensity 0.4,
	// the "Light Rays [Static]" choice 0x9e8739fa (stored as its two's-complement int).
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{
		14: v(map[uint16]Value{0: {Int: -1635304966}}),
		15: {Float: 3.8},
		16: {Float: 25},
		29: {Float: 0.4},
	}))}))
	if o.LightRays == nil || o.LightRays.Width != 3.8 || o.LightRays.Length != 25 || o.LightRays.Intensity != 0.4 || o.LightRays.Choice != 0x9e8739fa {
		t.Fatalf("rays-1 bag: %+v", o.LightRays)
	}

	// LOCAL-CHANGE (onyx, fix/forge-light-decode): a cone whose bag leaves .29 out takes the
	// registered default 10 (Library forge-light-bag.md aaf54e36), not 0.
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{
		14: v(map[uint16]Value{0: {Int: -1635304966}}),
	}))}))
	if o.LightRays == nil || o.LightRays.Intensity != 10 || o.LightRays.Width != 4 || o.LightRays.Length != 2 {
		t.Fatalf("default cone: %+v", o.LightRays)
	}

	// A bag with no cone choice names no cone, even with the other fields present; the light
	// field readers still see the bag (a light without a cone).
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{2: {Float: 1000}, 20: {Float: 20}}))}))
	if o.LightRays != nil {
		t.Fatalf("bag without a cone choice: %+v", o.LightRays)
	}
	if e := o.LightBrightness(); e == nil || *e != 1000 {
		t.Fatalf("brightness: %v", e)
	}
	// .20 m_farAttenuation, raw (the panel prints 200).
	if r := o.LightRange(); r != 20 {
		t.Fatalf("range: %v", r)
	}

	// No bag at all, or an empty list, gives no cone and no light fields.
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{}))
	if o.LightRays != nil || o.LightBrightness() != nil {
		t.Fatalf("bag without 18: %+v, %v", o.LightRays, o.LightBrightness())
	}
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: Value{Type: btList, Items: nil}}))
	if o.LightRays != nil || o.LightBrightness() != nil {
		t.Fatalf("empty bag list: %+v, %v", o.LightRays, o.LightBrightness())
	}
}

// TestReadLightRaysFades (LOCAL-CHANGE (infinite-theater-3d, onyx)) checks the cone's camera
// fades (.25 m_lightConeFadeStart, .26 m_lightConeFadeEnd, .36 / .37 the near fades), raw world
// units: the registered defaults 15 / 35 / 5 / 1 when the bag leaves them out (rays-1 of Solitude
// 9531540e carries none; a field equal to its default is not stored), the stored value when
// present (2a6fb091's cone lights store 10 / 12, once read x10 as 100 / 120), each on its own
// (25be4832 object 105 stores only .25 = 17.5).
func TestReadLightRaysFades(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }
	cone := func(extra map[uint16]Value) Object {
		fields := map[uint16]Value{
			14: v(map[uint16]Value{0: {Int: -1635304966}}),
			15: {Float: 3.8}, 16: {Float: 25}, 29: {Float: 0.4},
			21: {Uint: 0}, 27: {Uint: 0}, // rays-1 carries both flags false
		}
		for k, f := range extra {
			fields[k] = f
		}
		o := Object{}
		readGameplayBag(&o, v(map[uint16]Value{18: bag(v(fields))}))
		return o
	}
	near := func(got, want float64) bool { return math.Abs(got-want) < 1e-9 }
	fades := func(r *LightRays, start, end, nearStart, nearEnd float64) bool {
		return r != nil && near(r.FadeStart, start) && near(r.FadeEnd, end) && near(r.NearFadeStart, nearStart) && near(r.NearFadeEnd, nearEnd)
	}

	if o := cone(nil); !fades(o.LightRays, 15, 35, 5, 1) {
		t.Fatalf("rays-1 fades: %+v", o.LightRays)
	}
	if o := cone(map[uint16]Value{25: {Float: 10}, 26: {Float: 12}}); !fades(o.LightRays, 10, 12, 5, 1) {
		t.Fatalf("2a6fb091 fades: %+v", o.LightRays)
	}
	if o := cone(map[uint16]Value{25: {Float: 17.5}}); !fades(o.LightRays, 17.5, 35, 5, 1) {
		t.Fatalf("start only: %+v", o.LightRays)
	}
	if o := cone(map[uint16]Value{36: {Float: 2}, 37: {Float: 0.5}}); !fades(o.LightRays, 15, 35, 2, 0.5) {
		t.Fatalf("near fades: %+v", o.LightRays)
	}
	// Width and height left out: the registered defaults 4 / 2.
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{14: v(map[uint16]Value{0: {Int: -1635304966}}), 29: {Float: 1}}))}))
	if o.LightRays == nil || o.LightRays.Width != 4 || o.LightRays.Length != 2 {
		t.Fatalf("default cone size: %+v", o.LightRays)
	}
	// Fades on a light without a cone choice publish no cone.
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{25: {Float: 14.9}, 26: {Float: 34.9}}))}))
	if o.LightRays != nil {
		t.Fatalf("fades without a cone: %+v", o.LightRays)
	}
}

// TestLightBagGameDefaults (LOCAL-CHANGE (infinite-theater-3d, onyx)) checks the light readers'
// registered defaults (mapvar.go's light bag constants: a field equal to its default is not
// stored) and the switch: a bag with only .2 is range 10, near window 0 / 0.1, far start 0, cone
// 0 / 60, fog 1, active, static shadows on, dynamic off; rays-1 (.27 stored false) is inactive.
func TestLightBagGameDefaults(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }
	light := func(fields map[uint16]Value) Object {
		o := Object{}
		readGameplayBag(&o, v(map[uint16]Value{18: bag(v(fields))}))
		return o
	}
	o := light(map[uint16]Value{2: {Float: 32}})
	nb, ne := o.LightNearAttenuation()
	inner, outer := o.LightCone()
	static, dynamic := o.LightShadows()
	if o.LightRange() != 10 || nb != 0 || ne != 0.1 || o.LightFarAttenuationBegin() != 0 || inner != 0 || outer != 60 ||
		o.LightFogIntensity() != 1 || !o.LightActive() || !static || dynamic {
		t.Fatalf("defaults: range %v near %v/%v far start %v cone %v/%v fog %v active %v shadows %v/%v",
			o.LightRange(), nb, ne, o.LightFarAttenuationBegin(), inner, outer, o.LightFogIntensity(), o.LightActive(), static, dynamic)
	}
	// Every field stored: read raw, no x10.
	o = light(map[uint16]Value{
		2: {Float: 1000}, 7: {Float: 3}, 17: {Uint: 5}, 18: {Uint: 90}, 19: {Float: 0.8}, 20: {Float: 20},
		21: {Uint: 0}, 22: {Uint: 1}, 27: {Uint: 0}, 39: {Float: 0.2}, 40: {Float: 6}, 41: {Float: 0.5},
	})
	nb, ne = o.LightNearAttenuation()
	inner, outer = o.LightCone()
	static, dynamic = o.LightShadows()
	if o.LightRange() != 20 || nb != 0.2 || ne != 0.8 || o.LightFarAttenuationBegin() != 6 || inner != 5 || outer != 90 ||
		o.LightFogIntensity() != 0.5 || o.LightActive() || static || !dynamic {
		t.Fatalf("stored: range %v near %v/%v far start %v cone %v/%v fog %v active %v shadows %v/%v",
			o.LightRange(), nb, ne, o.LightFarAttenuationBegin(), inner, outer, o.LightFogIntensity(), o.LightActive(), static, dynamic)
	}
}

// TestLightBagFields (LOCAL-CHANGE (infinite-theater-3d)) checks the light field readers
// against the bag object 1475 of Solitude 9531540e carries: the outer cone angle (field 18, a
// direct uint8, degrees), the color (field 1, a direct uint32, an index into the object
// palette) and the fog (.41 m_fogIntensity, default 1; .7 is m_lightIntensityFunctionRate, read
// as the fog until 2026-12-04).
func TestLightBagFields(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{
		1:  {Uint: 73},
		18: {Uint: 90},
		7:  {Float: 3}, // m_lightIntensityFunctionRate: not the fog
	}))}))
	if _, a := o.LightCone(); a != 90 {
		t.Fatalf("outer cone: %v", a)
	}
	if f := o.LightFogIntensity(); f != 1 {
		t.Fatalf("fog: %v", f)
	}

	// The color index 73 is the real Solitude value; the test palette is 74 entries so the
	// index resolves, with entry 73 the color the test expects.
	palette := make([][3]float64, 74)
	palette[73] = [3]float64{0, 1, 0}
	objects := make([][3]float64, 74)
	objects[73] = [3]float64{1, 0.5, 0}
	// No field 28: the lighting palette.
	if c, ok := o.LightColor(objects, palette); !ok || c != [3]float64{0, 1, 0} {
		t.Fatalf("color: %v %v", c, ok)
	}
	if _, ok := o.LightColor(objects, nil); ok {
		t.Fatal("color without a palette")
	}
	if _, ok := o.LightColor(objects, palette[:1]); ok {
		t.Fatal("color past the palette")
	}
}

// TestLightColorPaletteSelector (LOCAL-CHANGE (infinite-theater-3d)) checks that field 28 names
// the palette field 1 indexes (infinite-library docs/research/vacancy-light-flags.md): 1 the
// object palette (Vacancy's warm lights, drawn magenta through the lighting one), 2 the lighting
// palette (Solitude's rays-1).
func TestLightColorPaletteSelector(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }
	objects := [][3]float64{{1, 0.612, 0.325}}
	lighting := [][3]float64{{1, 0.25, 0.953}}
	for _, tc := range []struct {
		name     string
		selector *Value
		want     [3]float64
	}{
		{"object palette", &Value{Uint: 1}, objects[0]},
		{"object palette, signed", &Value{Int: 1}, objects[0]},
		{"lighting palette", &Value{Uint: 2}, lighting[0]},
		{"no selector", nil, lighting[0]},
	} {
		fields := map[uint16]Value{1: {Uint: 0}, 2: {Float: 5}}
		if tc.selector != nil {
			fields[28] = *tc.selector
		}
		o := Object{}
		readGameplayBag(&o, v(map[uint16]Value{18: bag(v(fields))}))
		if c, ok := o.LightColor(objects, lighting); !ok || c != tc.want {
			t.Fatalf("%s: %v %v", tc.name, c, ok)
		}
	}
	// A light bag without a color index is white, with or without a selector (INFERRED,
	// vacancy-light-default-palette.md); an object without a light bag has no color.
	for _, fields := range []map[uint16]Value{{2: {Float: 19}}, {2: {Float: 5}, 28: {Uint: 1}}} {
		o := Object{}
		readGameplayBag(&o, v(map[uint16]Value{18: bag(v(fields))}))
		if c, ok := o.LightColor(objects, lighting); !ok || c != [3]float64{1, 1, 1} {
			t.Fatalf("colorless light %v: %v %v", fields, c, ok)
		}
	}
	if _, ok := (Object{}).LightColor(objects, lighting); ok {
		t.Fatal("color without a light bag")
	}
}

// TestLightBoxAndShadowStart (LOCAL-CHANGE (infinite-theater-3d, onyx)) checks the box against
// the owner's panels. Light 51 (Solitude object 529): box shape (#8.0[0].0, family 3) S5 518389,
// S6 758972, S7 = S8 426770 (16.16: 7.91, 11.581, 6.512, 6.512) and .30 m_obbCenterOffset (1.545,
// -0.7295, -9.892) give X -2.41..5.50, Y -6.52..5.061, Z -16.404..-3.38: the panel's Lower/Upper
// X -24.10 / 55.00, Y -65.20 / 50.61, Bottom -164.04, Top -33.80, each / 10 (the panel's 10x).
// .31 is empty there, .32 absent (Scale with Light Range on), .23 m_shadowStart 1 (panel 10). A
// light without a box shape (panel OBB off) has no box, whatever .31 holds.
func TestLightBoxAndShadowStart(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }
	slot := func(n int64) Value { return v(map[uint16]Value{0: {Int: n}}) }
	shape := bag(v(map[uint16]Value{0: bag(v(map[uint16]Value{
		0: {Int: 3}, 5: slot(518389), 6: slot(758972), 7: slot(426770), 8: slot(426770),
	}))}))
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{
		0: shape,
		18: bag(v(map[uint16]Value{
			2: {Float: 1000}, 20: {Float: 20}, 23: {Float: 1},
			30: v(map[uint16]Value{0: {Float: 1.545}, 1: {Float: -0.7295}, 2: {Float: -9.892}}),
			31: v(map[uint16]Value{}), 43: v(map[uint16]Value{}),
		})),
	}))
	box, ok := o.LightBox()
	if !ok || !box.ScaleWithAttenuation || box.YawPitchRoll != ([3]float64{}) {
		t.Fatalf("box %+v %v", box, ok)
	}
	panelMin := [3]float64{-24.10, -65.20, -164.04}
	panelMax := [3]float64{55.00, 50.61, -33.80}
	for i := range panelMin {
		if math.Abs(box.Min[i]*10-panelMin[i]) > 1e-3 || math.Abs(box.Max[i]*10-panelMax[i]) > 1e-3 {
			t.Fatalf("box %v..%v, panel / 10 %v..%v", box.Min, box.Max, panelMin, panelMax)
		}
	}
	if s := o.LightShadowStart(); s != 1 {
		t.Fatalf("shadow start %v", s)
	}
	// Panel OBB off: no shape; .31 holds the range-tracking size (2 x range), center 0.
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{
		2: {Float: 5}, 20: {Float: 10}, 31: v(map[uint16]Value{0: {Float: 20}, 1: {Float: 20}, 2: {Float: 20}}),
	}))}))
	if _, ok := o.LightBox(); ok {
		t.Fatal("box without a shape")
	}
	if s := o.LightShadowStart(); s != 0 {
		t.Fatalf("default shadow start %v", s)
	}
}

// TestLightGobo (LOCAL-CHANGE (infinite-theater-3d, onyx)): light 155 (object 1026) stores .11 =
// 0xc55779fd ("Craig", its panel's Gobo Type) as a struct{0: int32}; none without .11.
func TestLightGobo(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	bag := func(items ...Value) Value { return Value{Type: btList, Items: items} }
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{2: {Float: 1000}, 11: v(map[uint16]Value{0: {Int: -984122883}})}))}))
	if g := o.LightGobo(); g != 0xc55779fd {
		t.Fatalf("gobo %08x", g)
	}
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{18: bag(v(map[uint16]Value{2: {Float: 1000}}))}))
	if g := o.LightGobo(); g != 0 {
		t.Fatalf("no gobo %08x", g)
	}
}
