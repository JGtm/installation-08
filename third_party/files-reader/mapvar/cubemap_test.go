// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapvar

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. Pins the Forge Reflection Volume read
// (cubemap.go) against Jordan's Forge panel on Solitude.

import (
	"math"
	"os"
	"testing"
)

// solitudeReflectionVolumes is Jordan's Forge panel on Solitude (match eb7f2f94, 2026-12-03),
// in Forge display units (world x 10), "Reflection Volume" .. "Reflection Volume 7". Every one
// shows the defaults: Active on, Prism, Blend Distance 5, Parallax on, Intensity 1, Blend On Top off.
var solitudeReflectionVolumes = []struct{ pos, size [3]float64 }{
	{[3]float64{-168.45, -288.01, 802.25}, [3]float64{50.00, 113.59, 50.00}},
	{[3]float64{-112.22, -351.25, 817.06}, [3]float64{94.23, 130.72, 166.62}},
	{[3]float64{-29.71, -325.35, 811.33}, [3]float64{96.68, 113.59, 85.70}},
	{[3]float64{28.47, -276.13, 821.70}, [3]float64{128.62, 113.59, 161.86}},
	{[3]float64{86.19, -133.84, 818.11}, [3]float64{128.62, 164.96, 161.86}},
	// RV5: the stored variant's position is (-82.46, -216.38, 826.00); the panel read
	// (-76.73, -215.37, 835.76), INFERRED moved in Jordan's copy after the match. Its size matches.
	{[3]float64{-82.46, -216.38, 826.00}, [3]float64{214.62, 164.96, 161.86}},
	{[3]float64{-84.10, -85.46, 830.66}, [3]float64{214.62, 208.98, 161.86}},
	{[3]float64{-39.92, -9.30, 796.25}, [3]float64{320.27, 86.69, 50.00}},
}

// TestReflectionVolumeDefaults: an all-default record ({3: {}}, as on all of Solitude's) reads
// the panel defaults; no #8.28 reads nil.
func TestReflectionVolumeDefaults(t *testing.T) {
	v := func(fields map[uint16]Value) Value { return Value{Fields: fields} }
	o := Object{}
	readGameplayBag(&o, v(map[uint16]Value{28: {Type: btList, Items: []Value{v(map[uint16]Value{3: v(map[uint16]Value{})})}}}))
	rv := o.ReflectionVolume
	if rv == nil || rv.BlendDistance != 5 || rv.IntensityScale != 1 || rv.OriginOffset != (Vec3{}) || rv.RawType != 0 || rv.RawFlag6 {
		t.Fatalf("default record: %+v", rv)
	}
	o = Object{}
	readGameplayBag(&o, v(map[uint16]Value{}))
	if o.ReflectionVolume != nil {
		t.Fatalf("no #8.28: %+v", o.ReflectionVolume)
	}
}

// TestSolitudeReflectionVolumes reads Solitude's stored variant (MAPVAR_SOLITUDE_MVAR, the match's
// map.mvar; skipped without it) and checks its 8 volumes against the panel: type, position (world
// x 10), the box shape's full X/Y sizes and height (#7 + #8), and the defaults.
func TestSolitudeReflectionVolumes(t *testing.T) {
	path := os.Getenv("MAPVAR_SOLITUDE_MVAR")
	if path == "" {
		t.Skip("MAPVAR_SOLITUDE_MVAR not set")
	}
	buf, err := os.ReadFile(path) //nolint:gosec // test input
	if err != nil {
		t.Fatal(err)
	}
	vr, err := Parse(buf)
	if err != nil {
		t.Fatal(err)
	}
	var got []Object
	for _, o := range vr.Objects {
		if o.ReflectionVolume != nil {
			got = append(got, o)
		}
	}
	if len(got) != len(solitudeReflectionVolumes) {
		t.Fatalf("%d reflection volumes, want %d", len(got), len(solitudeReflectionVolumes))
	}
	near := func(a, b float64) bool { return math.Abs(a-b) < 0.006 }
	for _, want := range solitudeReflectionVolumes {
		found := false
		for _, o := range got {
			if !near(o.Pos.X*10, want.pos[0]) || !near(o.Pos.Y*10, want.pos[1]) || !near(o.Pos.Z*10, want.pos[2]) {
				continue
			}
			found = true
			s := o.ShapeRaw
			if o.TypeID != TypeIDReflectionVolume || s == nil || s.Family != shapeCodeBox {
				t.Errorf("%v: type %d shape %+v", want.pos, o.TypeID, s)
				continue
			}
			x := float64(s.S5) / fixedPointDivisor * 10
			y := float64(s.S6) / fixedPointDivisor * 10
			z := float64(s.S7+s.S8) / fixedPointDivisor * 10
			if !near(x, want.size[0]) || !near(y, want.size[1]) || !near(z, want.size[2]) {
				t.Errorf("%v: size (%.2f %.2f %.2f) want %v", want.pos, x, y, z, want.size)
			}
			rv := o.ReflectionVolume
			if rv.BlendDistance != 5 || rv.IntensityScale != 1 || rv.RawType != 0 || rv.RawFlag6 {
				t.Errorf("%v: properties %+v", want.pos, rv)
			}
		}
		if !found {
			t.Errorf("no volume at %v", want.pos)
		}
	}
}
