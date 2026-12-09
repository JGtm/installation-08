// LOCAL-CHANGE (infinite-theater-3d): synthetic cheap-light reader tests from infinite-library 2cb0850.
package library

import (
	"encoding/binary"
	"errors"
	"math"
	"testing"
)

// synthCheapLight is a synthetic `gldf` shaped like the Energy Sword's 4bdc0d8c (no game bytes):
// team color as a tint, a three-color periodic color of effect scale B, a two-piece multi-spline
// intensity of scale A (0 to 0.3, then 1.442 x - 0.4423, times 0.05) and a constant far
// attenuation of 3.
func synthCheapLight(intensity []byte) []byte {
	root := make([]byte, gldfRootSize)
	root[gldfOffVersion], root[gldfOffFlags], root[gldfOffOverride] = 6, GldfFlagTint, LightOverrideTeam
	root[gldfOffColor+gldfFnOffInput] = LightInputScaleB
	root[gldfOffIntensity+gldfFnOffInput] = LightInputScaleA
	binary.LittleEndian.PutUint32(root[gldfOffIntensity+gldfFnOffRange:], 0x1234)
	binary.LittleEndian.PutUint16(root[gldfOffIntensity+gldfFnOffModifier:], 2)
	binary.LittleEndian.PutUint32(root[gldfOffIntensity+gldfFnOffModInput:], 0x5678)
	for k, v := range []float32{0.05, 0.06, 55, 60, 1, 0.5, 0.25, 1, 0.125, 0.75, 0.375} {
		putF32(root, gldfOffFalloff+4*k, v)
	}
	color := fnBytes(FunctionPeriodic, 0x14, 3, 0, 0, words(2, float32(1), float32(0), float32(0), float32(1)))
	for s, w := range []uint32{0xff355193, 0xff3a4b82, 0x00000000, 0xff87472d} {
		binary.LittleEndian.PutUint32(color[fnOffMin+4*s:], w)
	}
	radius := fnBytes(FunctionConstant, 0x34, 0, 3, 3, nil)
	return synthTagRefs([][]byte{root, color, intensity, radius}, []synthRef{
		{target: 1, owner: 0, field: gldfOffColor + gldfFnOffData},
		{target: 2, owner: 0, field: gldfOffIntensity + gldfFnOffData},
		{target: 3, owner: 0, field: gldfOffRadius + gldfFnOffData},
	})
}

func swordIntensity() []byte {
	return fnBytes(FunctionMultiSpline, 0x34, 0, 0, 0.05, words(2, 4, float32(0.3066), float32(0), float32(0),
		4, float32(math.MaxFloat32), float32(1.442), float32(-0.4423)))
}

func TestReadCheapLight(t *testing.T) {
	l, err := ReadCheapLight(0x4bdc0d8c, synthCheapLight(swordIntensity()))
	if err != nil {
		t.Fatal(err)
	}
	if l.Version != 6 || l.Flags != GldfFlagTint || l.Override != LightOverrideTeam {
		t.Errorf("root %+v", l)
	}
	if l.FalloffBegin != 0.05 || l.NearFade != 0.06 || l.CameraFade != [2]float32{55, 60} || l.Diffuse != 1 || l.Specular != 0.5 ||
		l.Fog != 0.25 || l.Particle != 1 || l.MinRoughness != 0.125 || l.IntensityBalancing != 0.75 || l.AreaRadius != 0.375 {
		t.Errorf("scalars %+v", l)
	}
	c := l.Color
	if c.Input != LightInputScaleB || c.Function.Type != FunctionPeriodic || c.Function.Min != 0 || c.Function.Max != 1 ||
		c.Function.Color != nil || len(c.Function.Periodic) != 1 || c.Function.Periodic[0].Wave != 2 {
		t.Errorf("color function %+v", c)
	}
	// Three colors: header slots 0, 1 and 3 (slot 2 is the unset word), sRGB to linear.
	want := [][3]float32{{srgbToLinear(0x35), srgbToLinear(0x51), srgbToLinear(0x93)},
		{srgbToLinear(0x3a), srgbToLinear(0x4b), srgbToLinear(0x82)}, {srgbToLinear(0x87), srgbToLinear(0x47), srgbToLinear(0x2d)}}
	if len(c.Colors) != 3 || c.Colors[0] != want[0] || c.Colors[1] != want[1] || c.Colors[2] != want[2] {
		t.Errorf("colors %v, want %v", c.Colors, want)
	}
	in := l.Intensity
	if in.Input != LightInputScaleA || in.RangeVariable != 0x1234 || in.Modifier != 2 || in.ModifierInput != 0x5678 ||
		in.Function.Type != FunctionMultiSpline || in.Function.Max != 0.05 || len(in.Function.Curves) != 1 ||
		len(in.Function.Curves[0]) != 2 || in.Colors != nil {
		t.Errorf("intensity %+v", in)
	}
	if r := l.Radius; r.Input != LightInputAge || r.Function.Type != FunctionConstant || r.Function.Min != 3 {
		t.Errorf("radius %+v", r)
	}
}

func TestReadCheapLightRefusals(t *testing.T) {
	// A function type the decoder does not read.
	if _, err := ReadCheapLight(1, synthCheapLight(fnBytes(9, 0, 0, 0, 1, nil))); !errors.Is(err, ErrFunctionNotRead) {
		t.Errorf("exponent intensity: %v", err)
	}
	// A root of another size.
	if _, err := ReadCheapLight(1, synthTag([][]byte{make([]byte, gldfRootSize-4)})); err == nil {
		t.Error("short root read")
	}
	// A missing function.
	b := synthTag([][]byte{make([]byte, gldfRootSize)})
	if _, err := ReadCheapLight(1, b); err == nil {
		t.Error("light without functions read")
	}
}

func TestColorSlots(t *testing.T) {
	for n, want := range map[int][]int{0: nil, 1: {0}, 2: {0, 3}, 3: {0, 1, 3}, 4: {0, 1, 2, 3}, 5: nil} {
		got := ColorSlots(n)
		if len(got) != len(want) {
			t.Errorf("%d colors: %v, want %v", n, got, want)
			continue
		}
		for i := range got {
			if got[i] != want[i] {
				t.Errorf("%d colors: %v, want %v", n, got, want)
			}
		}
	}
}
