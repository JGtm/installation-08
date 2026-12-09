package mapvar

import "testing"

// withAllOverrides (LOCAL-CHANGE (infinite-theater-3d, onyx)) sets every override bit (fields 11
// and 12) on a synthetic Light & Atmosphere struct, so a fixture's stored values all apply.
func withAllOverrides(fields map[uint16]Value) map[uint16]Value {
	fields[11], fields[12] = overrideSet(0, 32), overrideSet(0, 11)
	return fields
}

// overrideSet is a stored override field: the set of indices from..to-1.
func overrideSet(from, to int) Value {
	var items []Value
	for i := from; i < to; i++ {
		items = append(items, Value{Uint: uint64(i)})
	}
	return Value{Items: items}
}

// TestReadLightingOverrideBits (LOCAL-CHANGE (infinite-theater-3d, onyx,
// fix/forge-override-bits)): a field applies only when its override bit is set. Fortress sets
// bits 0,1,3-7,21,22,27,31 and field 12's 0..9 (Library forge-sky-atmosphere.md, SOLVED
// 2026-12-04): of the fog it gets only the offset, of the sky only the Sky Tint pick, and its
// stored strengths, scales and volumetric range stay the canvas's. A set bit with the value
// absent still reads 0.
func TestReadLightingOverrideBits(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	set := func(idx ...int) Value {
		var items []Value
		for _, i := range idx {
			items = append(items, Value{Uint: uint64(i)})
		}
		return Value{Items: items}
	}
	stored := func() map[uint16]Value {
		return map[uint16]Value{
			0: {Float: 8}, 1: {Int: 104}, 18: {Int: 1}, 2: v(map[uint16]Value{0: {Float: 60}, 1: {Float: 30}}),
			3: {Float: 1}, 5: {Float: 5}, 9: v(map[uint16]Value{0: {Float: 10}}), 10: {Float: 2},
			13: {Type: 2, Uint: 1}, 14: {Float: 0.002}, 16: {Float: 1}, 17: {Float: 60},
			23: {Float: 1}, 24: {Float: 1}, 25: {Int: 55}, 26: {Int: 1}, 27: {Float: 1.15},
			28: {Int: 82}, 29: {Int: 2}, 30: {Float: 10},
			31: {Float: 0.5}, 32: {Float: 6}, 33: {Float: 1}, 34: {Float: 1500}, 35: {Float: 1},
			36: {Float: 0.7}, 37: {Float: 4}, 38: {Float: 0.4}, 39: {Int: 107}, 40: {Int: 2},
		}
	}
	root := func(f map[uint16]Value) Value { return v(map[uint16]Value{1: v(map[uint16]Value{39: v(f)})}) }

	// No bits: nothing applies, whatever is stored.
	none := readLighting(root(stored()))
	if none.SunIntensity != nil || none.SunColorIndex != 0 || none.SunColorSwitch != 0 || none.SunDirection != nil ||
		none.BounceIntensity != nil || none.SkyLightIntensity != nil || none.WindYaw != nil || none.WindSpeed != nil ||
		none.SkyIntensity != nil || none.SkySunIntensity != nil || none.SkyTintIntensity != nil || none.SunTintIntensity != nil ||
		none.SkyTint != nil || none.SunTint != nil || none.InscatterTint != nil || none.VolumetricEnabled != nil ||
		none.VolumetricDensity != nil || none.VolumetricNear != nil || none.VolumetricFar != nil {
		t.Fatalf("clear bits applied: %+v", none)
	}
	if f := none.Fog; f.Offset != nil || f.NearFalloff != nil || f.Intensity != nil || f.DepthScale != nil ||
		f.FalloffUp != nil || f.FalloffDown != nil || f.SkyIntensity != nil || f.Inscatter != nil {
		t.Fatalf("clear fog bits applied: %+v", f)
	}

	// Fortress's bits.
	fo := stored()
	fo[11], fo[12] = set(0, 1, 3, 4, 5, 6, 7, 21, 22, 27, 31), set(0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
	l := readLighting(root(fo))
	is := func(p *float64, w float64) bool { return p != nil && *p == w }
	if !is(l.SunIntensity, 8) || l.SunColorIndex != 104 || !is(l.BounceIntensity, 1) || !is(l.SkyLightIntensity, 5) ||
		!is(l.VolumetricDensity, 0.002) || l.SkyTint == nil || *l.SkyTint != (ColorPick{55, 1}) || !is(l.Fog.Offset, 0.5) {
		t.Fatalf("Fortress set fields: %+v", l)
	}
	if l.SkyIntensity != nil || l.SkySunIntensity != nil || l.SkyTintIntensity != nil || l.SunTint != nil ||
		l.SunTintIntensity != nil || l.VolumetricEnabled != nil || l.VolumetricNear != nil || l.VolumetricFar != nil ||
		l.WindYaw != nil || l.WindSpeed != nil {
		t.Fatalf("Fortress clear fields applied: %+v", l)
	}
	// Field 12's 0..9 are bits 32..41: the rest of the fog, Fake Inscattering and both sun axes.
	if !is(l.Fog.NearFalloff, 6) || !is(l.Fog.Inscatter, 0.4) || l.InscatterTint == nil ||
		l.SunDirection == nil || *l.SunDirection != (SunDirection{Yaw: 60, Pitch: 30}) {
		t.Fatalf("Fortress field 12: fog %+v inscatter %+v sun %+v", l.Fog, l.InscatterTint, l.SunDirection)
	}

	// A set bit whose value is absent reads 0; a lone yaw bit leaves the pitch to the canvas.
	sparse := map[uint16]Value{2: v(map[uint16]Value{0: {Float: 60}, 1: {Float: 30}}), 11: set(25, 31), 12: set(8)}
	s := readLighting(root(sparse))
	if !is(s.SkyIntensity, 0) || !is(s.Fog.Offset, 0) || s.Fog.NearFalloff != nil {
		t.Fatalf("set bit with absent value: %+v fog %+v", s, s.Fog)
	}
	if s.SunDirection == nil || *s.SunDirection != (SunDirection{Yaw: 60, CanvasPitch: true}) {
		t.Fatalf("yaw-only sun: %+v", s.SunDirection)
	}
}

// TestReadSkyLighting (LOCAL-CHANGE) checks the named sky fields.
func TestReadSkyLighting(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	root := v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{23: {Float: 1}, 25: {Int: 66}, 26: {Int: 2}, 27: {Float: 1}}))})})
	l := readLighting(root)
	if l == nil || l.SkyIntensity == nil || *l.SkyIntensity != 1 || l.SkyTint == nil || *l.SkyTint != (ColorPick{66, 2}) || l.SkyTintIntensity == nil || *l.SkyTintIntensity != 1 {
		t.Fatalf("sky fields: %+v", l)
	}
	missing := readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{}))})}))
	if missing.SkyIntensity == nil || *missing.SkyIntensity != 0 || missing.SkyTintIntensity == nil || *missing.SkyTintIntensity != 0 || missing.SkyTint != nil {
		t.Fatalf("absent fields: %+v", missing)
	}
}

// TestReadLighting (LOCAL-CHANGE (infinite-theater-3d)): root[1][39] gives the Sunlight intensity,
// its color override index and the override's switch; an absent block gives nil.
func TestReadLighting(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	root := v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{0: {Float: 25}, 1: {Int: 104}, 18: {Int: 1}}))})})
	l := readLighting(root)
	if l == nil || l.SunIntensity == nil || *l.SunIntensity != 25 || l.SunColorIndex != 104 || l.SunColorSwitch != SunColorOverrideOn {
		t.Fatalf("lighting %+v", l)
	}
	if readLighting(v(map[uint16]Value{1: v(map[uint16]Value{0: {Int: 3}})})) != nil {
		t.Fatal("lighting read without options")
	}
	if l := readLighting(v(map[uint16]Value{1: v(map[uint16]Value{39: v(map[uint16]Value{5: {Float: 2}})})})); l == nil || l.SunIntensity != nil || l.SunDirection != nil {
		t.Fatalf("absent intensity or direction read: %+v", l)
	}
}

// TestReadSunDirection (LOCAL-CHANGE (infinite-theater-3d)): root[1][39][2] is {0: yaw, 1: pitch},
// a left-out sub-field reading 0. The fixtures are the stored values: Fortress {60, 30}; Origin
// stores only its pitch, 330.
func TestReadSunDirection(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	root := func(dir Value) Value {
		return v(map[uint16]Value{1: v(map[uint16]Value{39: v(withAllOverrides(map[uint16]Value{0: {Float: 2}, 2: dir}))})})
	}
	for _, c := range []struct {
		name string
		dir  Value
		want SunDirection
	}{
		{"Fortress", v(map[uint16]Value{0: {Float: 60}, 1: {Float: 30}}), SunDirection{Yaw: 60, Pitch: 30}},
		{"Origin", v(map[uint16]Value{1: {Float: 330}}), SunDirection{Yaw: 0, Pitch: 330}},
	} {
		l := readLighting(root(c.dir))
		if l == nil || l.SunDirection == nil || *l.SunDirection != c.want {
			t.Fatalf("%s: %+v", c.name, l)
		}
	}
}
