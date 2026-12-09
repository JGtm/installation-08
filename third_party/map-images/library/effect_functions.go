// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's effect_functions.go
// (infinite-library 85a64c2, 2026-11-22). The 2-to-4-color gradient decode (MappingFunction.Colors,
// below) is a further port of infinite-library commit 6c721e1 ("decode 2-to-4-color mapping
// function gradients", effect_functions.go), landed there after 85a64c2.
package library

// The engine's mapping functions, as a particle emitter's properties and a weapon's object
// functions carry them: what the effect viewer evaluates to move, size and color a particle.
//
// LAYOUT (ported from Infinite Theater 3D's third_party/map-images/himap, emissif_fonctions.go
// and effet_arme.go, measured there on the installed game; see NOTICE.md). A mapping function is
// the bytes of a data field (24-byte header in its record, the bytes in the block the tag's data
// reference table names for it):
//
//	+0x00 type u8 (0 identity, 1 constant, 2 transition, 3 periodic, 4 linear, 5 linear key,
//	      6 multi-linear key, 7 spline, 8 multi-spline, 9 exponent, 10 spline2)
//	+0x01 flags u8 (bit 0: ranged, two sub-functions mixed by the range input)
//	+0x02 color count u8 (a color function: its colors in the header words, ARGB 8 bits each)
//	+0x04 output min f32, +0x08 output max f32 (a color function holds its first color at +0x04)
//	+0x1c size of the sub-function bytes u32, the sub-function bytes from +0x20
//
// The value is Min + (Max - Min) x the sub-function's value. Read here: identity (the input),
// constant (Min, or Min to Max by the range input when ranged), transition (clamps its input to
// [Min, Max]; the 12-byte sub-function is read but not evaluated: the 8 in the weapons' effects
// all hold Min=0, Max=1), periodic (20-byte sub-functions: wave u8, frequency, phase, min, max
// f32; one, two when ranged) and multi-spline (per curve a u32 piece count, then per piece a u32
// code, the f32 end of the piece on the input and its coefficients from the highest degree: four
// for a cubic piece, code low byte 7, four and then start, width and exponent for a kind-10 piece
// (LOCAL-CHANGE (infinite-theater-3d)), two otherwise; the last piece of a curve ends at the largest
// float, and the bytes are consumed exactly; a few functions of the weapons' effects carry 20 bytes
// past their curves that do not read as a further curve, and are refused,
// census_effects_gamefiles_test.go). Every other type is refused, never approximated: the systems
// that carry one are left out by the caller and counted
// (census_weapon_effects_gamefiles_test.go).
//
// The four bytes before a property's data field are its variables (input, range input, output
// modifier, modifier input), the engine's input enumeration: 0 particle age, 1 system age, 2
// particle random, 3 system random, 4 to 7 particle correlations, 10 emission time, 11 camera
// distance, 12 game time, 13 effect scale A, 14 effect scale B (community layout names; the
// viewer's simulation reads them, effects.js).

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// Mapping function types read.
const (
	FunctionIdentity    = 0
	FunctionConstant    = 1
	FunctionTransition  = 2
	FunctionPeriodic    = 3
	FunctionMultiSpline = 8
)

// Layout of a mapping function's bytes (see the header).
const (
	fnOffType          = 0x00
	fnOffFlags         = 0x01
	fnOffColors        = 0x02
	fnOffMin           = 0x04
	fnOffMax           = 0x08
	fnOffSubSize       = 0x1c
	fnHeaderSize       = 0x20
	fnFlagRanged       = 0x01
	fnTransitionSize   = 12 // a transition sub-function: 3 words (clamped to [0, MaxWord])
	fnPeriodicSize     = 20
	fnPieceCubic       = 7 // a multi-spline piece's code, low byte: cubic (else a line)
	// LOCAL-CHANGE (infinite-theater-3d): kind 10, a cubic in u = sign(t) |t|^e of the piece's own
	// t = (x - start) / width; seven words: 4 coefficients, start, width, e (the exe's evaluator
	// 0x140474172; Library 92cdefd5, docs/research/shield-break.md).
	fnPieceLocalCubic  = 10
	fnPiecesMax        = 64
	fnCubicCoefs       = 4
	fnLineCoefs        = 2
	fnVariablesBytes   = 4 // input, range input, output modifier, modifier input
	fnVariablesInput   = 0
	fnVariablesRange   = 1
	fnVariablesModOp   = 2
	fnVariablesModFrom = 3
)

// ErrFunctionNotRead reports a mapping function of a type the reader does not decode, or whose
// bytes do not match their type.
var ErrFunctionNotRead = errors.New("library: mapping function not read")

// CurvePiece is one piece of a multi-spline: the polynomial in the input (coefficients from the
// highest degree) up to End. LOCAL-CHANGE (infinite-theater-3d): a kind-10 piece (Width above 0) is
// the polynomial in u = sign(t) |t|^Exponent, t = (x - Start) / Width.
type CurvePiece struct {
	End      float32   `json:"end"`
	Coefs    []float32 `json:"coefs"`
	Start    float32   `json:"start,omitempty"`
	Width    float32   `json:"width,omitempty"`
	Exponent float32   `json:"exponent,omitempty"`
}

// PeriodicWave is a periodic sub-function: Wave(Frequency x input + Phase) brought into [Min, Max].
// Waves: 0 one, 1 zero, 2 cosine, 3 cosine with variable period, 4 diagonal, 5 diagonal with
// variable period, 6 slide, 7 slide with variable period, 8 noise, 9 jitter, 10 wander, 11 spark.
type PeriodicWave struct {
	Wave      int     `json:"wave"`
	Frequency float32 `json:"frequency"`
	Phase     float32 `json:"phase"`
	Min       float32 `json:"min"`
	Max       float32 `json:"max"`
}

// MappingFunction is a decoded mapping function with the variables that feed it (zero for an
// object function's mapping, whose input is its import).
type MappingFunction struct {
	Input         int  `json:"input"`
	RangeInput    int  `json:"rangeInput"`
	Modifier      int  `json:"modifier,omitempty"`
	ModifierInput int  `json:"modifierInput,omitempty"`
	Type          int  `json:"type"`
	Ranged        bool `json:"ranged,omitempty"`
	// Min and Max: the output range (a color function's are its header's color words, unused).
	Min float32 `json:"min"`
	Max float32 `json:"max"`
	// Curves: a multi-spline's curves (two when ranged).
	Curves [][]CurvePiece `json:"curves,omitempty"`
	// Periodic: a periodic function's sub-functions (two when ranged).
	Periodic []PeriodicWave `json:"periodic,omitempty"`
	// Color: a color function's first color (linear RGB), when its header names exactly one.
	Color *[3]float32 `json:"color,omitempty"`
	// Colors: a multi-color gradient function's header colors (2..4 linear RGB stops at
	// +0x04..+0x10), interpolated along [0, 1] by the sub-function's output (infinite-library
	// 6c721e1 effect_functions.go: 2-color stops at +0x04 and +0x10, 3/4-color stops contiguous from
	// +0x04; same header the cheap light's ColorSlots names, cheap_light.go).
	Colors [][3]float32 `json:"colors,omitempty"`
}

// finite returns v, or 0 when it is not a finite number (JSON has no NaN).
func finite(v float32) float32 {
	if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
		return 0
	}
	return v
}

func f32At(b []byte, o int) float32 { return math.Float32frombits(binary.LittleEndian.Uint32(b[o:])) }

// DecodeMappingFunction decodes a mapping function's bytes `b`, fed by the four variable bytes
// `vars` (nil for none).
func DecodeMappingFunction(vars, b []byte) (MappingFunction, error) {
	if len(b) < fnHeaderSize {
		return MappingFunction{}, fmt.Errorf("%w: %d bytes, a header is %d", ErrFunctionNotRead, len(b), fnHeaderSize)
	}
	f := MappingFunction{Type: int(b[fnOffType]), Ranged: b[fnOffFlags]&fnFlagRanged != 0,
		Min: finite(f32At(b, fnOffMin)), Max: finite(f32At(b, fnOffMax))}
	if len(vars) >= fnVariablesBytes {
		f.Input, f.RangeInput = int(vars[fnVariablesInput]), int(vars[fnVariablesRange])
		f.Modifier, f.ModifierInput = int(vars[fnVariablesModOp]), int(vars[fnVariablesModFrom])
	}
	n := u32(b, fnOffSubSize)
	if n < 0 || fnHeaderSize+n > len(b) {
		return MappingFunction{}, fmt.Errorf("%w: %d bytes of sub-functions in %d", ErrFunctionNotRead, n, len(b))
	}
	sub := b[fnHeaderSize : fnHeaderSize+n]
	curves := 1
	if f.Ranged {
		curves = 2
	}
	switch f.Type {
	case FunctionIdentity, FunctionConstant:
	case FunctionTransition:
		// A "transition" function clamps its input to [Min, Max] (the 8 in the weapons' effects
		// all hold Min=0, Max=1; the sub-function's 12 bytes are read but not evaluated: the
		// first word is a near-1.0 float, the second 0, the third 1).
		if len(sub) < fnTransitionSize {
			return MappingFunction{}, fmt.Errorf("%w: transition with %d bytes of sub-functions, %d expected", ErrFunctionNotRead, len(sub), fnTransitionSize)
		}
	case FunctionPeriodic:
		if len(sub) != curves*fnPeriodicSize {
			return MappingFunction{}, fmt.Errorf("%w: periodic with %d bytes of sub-functions, %d expected", ErrFunctionNotRead, len(sub), curves*fnPeriodicSize)
		}
		for o := 0; o < len(sub); o += fnPeriodicSize {
			f.Periodic = append(f.Periodic, PeriodicWave{Wave: int(sub[o]), Frequency: finite(f32At(sub, o+4)),
				Phase: finite(f32At(sub, o+8)), Min: finite(f32At(sub, o+12)), Max: finite(f32At(sub, o+16))})
		}
	case FunctionMultiSpline:
		c, err := multiSplineCurves(sub, curves)
		if err != nil {
			return MappingFunction{}, err
		}
		f.Curves = c
	default:
		return MappingFunction{}, fmt.Errorf("%w: type %d", ErrFunctionNotRead, f.Type)
	}
	if nc := int(b[fnOffColors]); nc == 1 {
		w := uint32(u32(b, fnOffMin))
		c := [3]float32{srgbToLinear(uint8(w >> 16)), srgbToLinear(uint8(w >> 8)), srgbToLinear(uint8(w))}
		f.Color = &c
	} else if nc >= 2 && nc <= 4 {
		// A 2-to-4-color gradient (infinite-library 6c721e1). LOCAL-CHANGE (onyx): its stops are
		// read in the header slots cheap_light.go ColorSlots measured on every light tag (two
		// colors slots 0 and 3, three slots 0, 1 and 3, four all four; TestCensusCheapLights: slot 2
		// zero on 38 of 39 three-color lights). Upstream reads three colors contiguously from
		// slot 0 (0, 1, 2), which that census contradicts; the header is the same function header.
		f.Colors = colorStops(b)
	}
	return f, nil
}

// multiSplineCurves decodes `n` multi-spline curves back to back (see the header).
func multiSplineCurves(b []byte, n int) ([][]CurvePiece, error) {
	o := 0
	next := func() (uint32, bool) {
		if o+4 > len(b) {
			return 0, false
		}
		v := binary.LittleEndian.Uint32(b[o:])
		o += 4
		return v, true
	}
	var out [][]CurvePiece
	for k := 0; k < n; k++ {
		pieces, ok := next()
		if !ok || pieces == 0 || pieces > fnPiecesMax {
			return nil, fmt.Errorf("%w: multi-spline curve %d with %d pieces", ErrFunctionNotRead, k, pieces)
		}
		curve := make([]CurvePiece, 0, pieces)
		for p := uint32(0); p < pieces; p++ {
			code, ok1 := next()
			end, ok2 := next()
			if !ok1 || !ok2 {
				return nil, fmt.Errorf("%w: multi-spline piece %d truncated", ErrFunctionNotRead, p)
			}
			nc := fnLineCoefs
			if code&0xff == fnPieceCubic || code&0xff == fnPieceLocalCubic {
				nc = fnCubicCoefs
			}
			piece := CurvePiece{End: math.Float32frombits(end)}
			for c := 0; c < nc; c++ {
				v, ok := next()
				if !ok {
					return nil, fmt.Errorf("%w: multi-spline piece %d truncated", ErrFunctionNotRead, p)
				}
				piece.Coefs = append(piece.Coefs, finite(math.Float32frombits(v)))
			}
			if code&0xff == fnPieceLocalCubic { // LOCAL-CHANGE (infinite-theater-3d): start, width, exponent
				var w [3]float32
				for i := range w {
					v, ok := next()
					if !ok {
						return nil, fmt.Errorf("%w: multi-spline piece %d truncated", ErrFunctionNotRead, p)
					}
					w[i] = finite(math.Float32frombits(v))
				}
				if !(w[1] > 0) {
					return nil, fmt.Errorf("%w: multi-spline piece %d of width %v", ErrFunctionNotRead, p, w[1])
				}
				piece.Start, piece.Width, piece.Exponent = w[0], w[1], w[2]
			}
			curve = append(curve, piece)
		}
		if curve[len(curve)-1].End != math.MaxFloat32 {
			return nil, fmt.Errorf("%w: multi-spline curve %d does not end at the largest float", ErrFunctionNotRead, k)
		}
		out = append(out, curve)
	}
	// A few multi-splines in the weapons' effects carry 20 bytes (5 f32 words) past their curves
	// (2026-11-22 dump: the 4 object-function mappings and the 13 emitter properties all hold
	// exactly 20). The tail is not evaluated; it is read and ignored. Other leftover counts are
	// refused.
	if leftover := len(b) - o; leftover != 0 && leftover != 20 {
		return nil, fmt.Errorf("%w: multi-spline with %d bytes left over", ErrFunctionNotRead, leftover)
	}
	return out, nil
}

// srgbToLinear turns an 8-bit sRGB component into linear.
func srgbToLinear(v uint8) float32 {
	c := float64(v) / 255
	if c <= 0.04045 {
		return float32(c / 12.92)
	}
	return float32(math.Pow((c+0.055)/1.055, 2.4))
}
