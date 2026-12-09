// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's effect_functions_test.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"encoding/binary"
	"errors"
	"math"
	"testing"
)

// fnBytes builds a mapping function's bytes: the header, then the sub-function bytes.
func fnBytes(typ, flags, colors byte, lo, hi float32, sub []byte) []byte {
	b := make([]byte, fnHeaderSize, fnHeaderSize+len(sub))
	b[fnOffType], b[fnOffFlags], b[fnOffColors] = typ, flags, colors
	binary.LittleEndian.PutUint32(b[fnOffMin:], math.Float32bits(lo))
	binary.LittleEndian.PutUint32(b[fnOffMax:], math.Float32bits(hi))
	binary.LittleEndian.PutUint32(b[fnOffSubSize:], uint32(len(sub)))
	return append(b, sub...)
}

// words appends little-endian u32 words: an int as itself, a float32 as its bits.
func words(vs ...any) []byte {
	var b []byte
	for _, v := range vs {
		switch x := v.(type) {
		case int:
			b = binary.LittleEndian.AppendUint32(b, uint32(x))
		case float32:
			b = binary.LittleEndian.AppendUint32(b, math.Float32bits(x))
		default:
			panic("words: an int or a float32")
		}
	}
	return b
}

func TestDecodeConstantAndIdentity(t *testing.T) {
	f, err := DecodeMappingFunction([]byte{13, 2, 1, 14}, fnBytes(FunctionConstant, fnFlagRanged, 0, 0.2, 0.135, nil))
	if err != nil {
		t.Fatal(err)
	}
	if f.Type != FunctionConstant || !f.Ranged || f.Min != 0.2 || f.Max != 0.135 || f.Input != 13 || f.RangeInput != 2 ||
		f.Modifier != 1 || f.ModifierInput != 14 || f.Color != nil {
		t.Errorf("constant %+v", f)
	}
	f, err = DecodeMappingFunction(nil, fnBytes(FunctionIdentity, 0, 0, 0, 20, nil))
	if err != nil || f.Type != FunctionIdentity || f.Max != 20 || f.Input != 0 {
		t.Errorf("identity %+v %v", f, err)
	}
}

func TestDecodeColor(t *testing.T) {
	b := fnBytes(FunctionConstant, 0, 1, 0, 0, nil)
	binary.LittleEndian.PutUint32(b[fnOffMin:], 0xff_ff_80_00) // ARGB: white-ish red, half green, no blue
	f, err := DecodeMappingFunction(nil, b)
	if err != nil || f.Color == nil {
		t.Fatalf("%+v %v", f, err)
	}
	if c := *f.Color; c[0] != 1 || c[2] != 0 || math.Abs(float64(c[1])-0.2158605) > 1e-5 {
		t.Errorf("color %v", c)
	}
	if f.Min != 0 { // the color word read as a float is a NaN, which JSON cannot carry
		t.Errorf("min %v", f.Min)
	}
}

// TestDecodeColorGradient ports infinite-library 6c721e1's own encoding (effect_functions.go,
// nc == 2/3/4 branches): a 2-color gradient's stops sit at +0x04 and +0x10, a 3- or 4-color
// gradient's sit contiguously from +0x04.
func TestDecodeColorGradient(t *testing.T) {
	put := func(b []byte, off int, argb uint32) { binary.LittleEndian.PutUint32(b[off:], argb) }

	// Two colors: red at +0x04 (slot 0), blue at +0x10 (slot 3); the gap slots (+0x08, +0x0c) must
	// not be read.
	b2 := fnBytes(FunctionConstant, 0, 2, 0, 0, nil)
	put(b2, fnOffMin, 0xff_ff_00_00)   // +0x04: opaque red
	put(b2, fnOffMin+4, 0xff_00_ff_00) // +0x08: unread (green)
	put(b2, fnOffMin+8, 0xff_ff_ff_00) // +0x0c: unread (yellow)
	put(b2, fnOffMin+12, 0xff_00_00_ff)
	f2, err := DecodeMappingFunction(nil, b2)
	if err != nil {
		t.Fatal(err)
	}
	if len(f2.Colors) != 2 || f2.Color != nil {
		t.Fatalf("2-color: %+v", f2)
	}
	if c := f2.Colors[0]; c[0] != 1 || c[1] != 0 || c[2] != 0 {
		t.Errorf("2-color stop 0 (red): %v", c)
	}
	if c := f2.Colors[1]; c[0] != 0 || c[1] != 0 || c[2] != 1 {
		t.Errorf("2-color stop 1 (blue): %v", c)
	}

	// Three colors: slots 0, 1 and 3 (+0x04, +0x08, +0x10: red, green, blue), as ColorSlots
	// measured on the light tags; slot 2 (+0x0c) is unset in the tags and unread.
	b3 := fnBytes(FunctionConstant, 0, 3, 0, 0, nil)
	put(b3, fnOffMin, 0xff_ff_00_00)
	put(b3, fnOffMin+4, 0xff_00_ff_00)
	put(b3, fnOffMin+8, 0x00_ff_ff_ff) // slot 2: unread
	put(b3, fnOffMin+12, 0xff_00_00_ff)
	f3, err := DecodeMappingFunction(nil, b3)
	if err != nil {
		t.Fatal(err)
	}
	if len(f3.Colors) != 3 {
		t.Fatalf("3-color: %+v", f3)
	}
	if c := f3.Colors[0]; c[0] != 1 || c[1] != 0 || c[2] != 0 {
		t.Errorf("3-color stop 0 (red): %v", c)
	}
	if c := f3.Colors[1]; c[0] != 0 || c[1] != 1 || c[2] != 0 {
		t.Errorf("3-color stop 1 (green): %v", c)
	}
	if c := f3.Colors[2]; c[0] != 0 || c[1] != 0 || c[2] != 1 {
		t.Errorf("3-color stop 2 (blue): %v", c)
	}

	// Four colors: contiguous at +0x04, +0x08, +0x0c, +0x10 (red, green, blue, white).
	b4 := fnBytes(FunctionConstant, 0, 4, 0, 0, nil)
	put(b4, fnOffMin, 0xff_ff_00_00)
	put(b4, fnOffMin+4, 0xff_00_ff_00)
	put(b4, fnOffMin+8, 0xff_00_00_ff)
	put(b4, fnOffMin+12, 0xff_ff_ff_ff)
	f4, err := DecodeMappingFunction(nil, b4)
	if err != nil {
		t.Fatal(err)
	}
	if len(f4.Colors) != 4 {
		t.Fatalf("4-color: %+v", f4)
	}
	if c := f4.Colors[3]; c[0] != 1 || c[1] != 1 || c[2] != 1 {
		t.Errorf("4-color stop 3 (white): %v", c)
	}
}

func TestDecodeTransition(t *testing.T) {
	// The 8 type-2 functions in the weapons' effects all hold these bytes (2026-11-22 dump):
	// Min=0, Max=1, 12-byte sub-function (0x04cdcdcd, 0, 1).
	sub := words(int(0x04cdcdcd), 0, 1)
	f, err := DecodeMappingFunction(nil, fnBytes(FunctionTransition, 0, 0, 0, 1, sub))
	if err != nil {
		t.Fatal(err)
	}
	if f.Type != FunctionTransition || f.Min != 0 || f.Max != 1 {
		t.Errorf("transition %+v", f)
	}
	// Too few bytes for the sub-function.
	if _, err := DecodeMappingFunction(nil, fnBytes(FunctionTransition, 0, 0, 0, 1, sub[:8])); !errors.Is(err, ErrFunctionNotRead) {
		t.Errorf("short transition: %v", err)
	}
}

func TestDecodePeriodic(t *testing.T) {
	sub := append([]byte{2, 0, 0, 0}, words(float32(3), float32(0.25), float32(-1), float32(1))...)
	f, err := DecodeMappingFunction(nil, fnBytes(FunctionPeriodic, 0, 0, 0, 1, sub))
	if err != nil {
		t.Fatal(err)
	}
	if len(f.Periodic) != 1 || f.Periodic[0] != (PeriodicWave{Wave: 2, Frequency: 3, Phase: 0.25, Min: -1, Max: 1}) {
		t.Errorf("periodic %+v", f.Periodic)
	}
	// Ranged: two sub-functions; one is refused.
	if _, err := DecodeMappingFunction(nil, fnBytes(FunctionPeriodic, fnFlagRanged, 0, 0, 1, sub)); !errors.Is(err, ErrFunctionNotRead) {
		t.Errorf("ranged periodic with one wave: %v", err)
	}
}

func TestDecodeMultiSpline(t *testing.T) {
	// One curve, two pieces: a line up to 0.5, then a cubic to the end.
	sub := words(2, 0, float32(0.5), float32(2), float32(0), 7, float32(math.MaxFloat32), float32(1), float32(0), float32(0), float32(1))
	f, err := DecodeMappingFunction([]byte{0, 0, 0, 0}, fnBytes(FunctionMultiSpline, 0, 0, 1, 0, sub))
	if err != nil {
		t.Fatal(err)
	}
	if len(f.Curves) != 1 || len(f.Curves[0]) != 2 || f.Curves[0][0].End != 0.5 || len(f.Curves[0][0].Coefs) != 2 ||
		len(f.Curves[0][1].Coefs) != 4 || f.Curves[0][1].Coefs[3] != 1 || f.Min != 1 || f.Max != 0 {
		t.Errorf("multi-spline %+v", f)
	}
}

// TestDecodeMultiSplineLocalCubic (LOCAL-CHANGE (infinite-theater-3d)): a kind-10 piece carries
// seven words, its cubic's four coefficients, start, width and the exponent of u = sign(t) |t|^e
// (the exe's evaluator 0x140474172). The shield break pop's intensity (effe 85659616, prt3
// a5580db0) is one, read before as the line 2x - 3 and a 20-byte tail.
func TestDecodeMultiSplineLocalCubic(t *testing.T) {
	pop := words(1, 10, float32(math.MaxFloat32), float32(2), float32(-3), float32(0), float32(1), float32(0), float32(1), float32(2.2272725))
	f, err := DecodeMappingFunction(nil, fnBytes(FunctionMultiSpline, 0, 0, 0, 5, pop))
	if err != nil {
		t.Fatal(err)
	}
	if len(f.Curves) != 1 || len(f.Curves[0]) != 1 {
		t.Fatalf("pop curves %+v", f.Curves)
	}
	p := f.Curves[0][0]
	if len(p.Coefs) != 4 || p.Coefs[3] != 1 || p.Start != 0 || p.Width != 1 || p.Exponent != float32(2.2272725) {
		t.Errorf("pop piece %+v", p)
	}
	flat := words(1, 10, float32(math.MaxFloat32), float32(0), float32(0), float32(0), float32(1), float32(0), float32(0), float32(1))
	if _, err := DecodeMappingFunction(nil, fnBytes(FunctionMultiSpline, 0, 0, 0, 1, flat)); !errors.Is(err, ErrFunctionNotRead) {
		t.Errorf("zero width: %v", err)
	}
}

func TestDecodeMultiSplineTail(t *testing.T) {
	// A multi-spline with a 20-byte tail (5 f32 words) past its curves: the 4 object-function
	// mappings and the 13 emitter properties in the weapons' effects (2026-11-22 dump).
	line := words(1, 0, float32(math.MaxFloat32), float32(1), float32(0))
	tail := append(line, make([]byte, 20)...)
	f, err := DecodeMappingFunction(nil, fnBytes(FunctionMultiSpline, 0, 0, 0, 1, tail))
	if err != nil {
		t.Fatal(err)
	}
	if len(f.Curves) != 1 || len(f.Curves[0]) != 1 {
		t.Errorf("multi-spline with tail %+v", f)
	}
	// A tail of 16 bytes is still refused (only exactly 0 or 20 is allowed).
	short := append(line, make([]byte, 16)...)
	if _, err := DecodeMappingFunction(nil, fnBytes(FunctionMultiSpline, 0, 0, 0, 1, short)); !errors.Is(err, ErrFunctionNotRead) {
		t.Errorf("16-byte tail: %v", err)
	}
}

func TestDecodeRefusals(t *testing.T) {
	line := func(end float32) []byte { return words(1, 0, end, float32(1), float32(0)) }
	cases := map[string][]byte{
		"short header":       make([]byte, fnHeaderSize-1),
		"unread type":        fnBytes(7, 0, 0, 0, 1, nil),
		"sub-size past end":  append(fnBytes(FunctionMultiSpline, 0, 0, 0, 1, nil)[:fnOffSubSize], words(100, 0)...),
		"end not max":        fnBytes(FunctionMultiSpline, 0, 0, 0, 1, line(1)),
		"bytes left over":    fnBytes(FunctionMultiSpline, 0, 0, 0, 1, append(line(math.MaxFloat32), 0, 0, 0, 0)),
		"truncated piece":    fnBytes(FunctionMultiSpline, 0, 0, 0, 1, line(math.MaxFloat32)[:16]),
		"no piece":           fnBytes(FunctionMultiSpline, 0, 0, 0, 1, words(0)),
		"one curve, ranged":  fnBytes(FunctionMultiSpline, fnFlagRanged, 0, 0, 1, line(math.MaxFloat32)),
		"periodic too short": fnBytes(FunctionPeriodic, 0, 0, 0, 1, make([]byte, 12)),
	}
	for name, b := range cases {
		if _, err := DecodeMappingFunction(nil, b); !errors.Is(err, ErrFunctionNotRead) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestSRGBToLinear(t *testing.T) {
	for v, want := range map[uint8]float64{0: 0, 255: 1, 10: 10.0 / 255 / 12.92, 128: 0.2158605} {
		if got := float64(srgbToLinear(v)); math.Abs(got-want) > 1e-5 {
			t.Errorf("%d: %v, want %v", v, got, want)
		}
	}
}
