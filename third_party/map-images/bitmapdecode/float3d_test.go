// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package bitmapdecode

import (
	"encoding/binary"
	"errors"
	"math"
	"testing"
)

// bitsF32 renders v as little-endian rgba32f channel bytes.
func bitsF32(v float32) []byte {
	b := make([]byte, 4)
	binary.LittleEndian.PutUint32(b, math.Float32bits(v))
	return b
}

// bitsF16 renders one of the test half values as little-endian rgba16f channel bytes.
func bitsF16(v float32) []byte {
	var h uint16
	switch v {
	case 0:
		h = 0x0000
	case 0.5:
		h = 0x3800
	case 1:
		h = 0x3C00
	case 1.5:
		h = 0x3E00
	case 2:
		h = 0x4000
	default:
		panic("test half value")
	}
	b := make([]byte, 2)
	binary.LittleEndian.PutUint16(b, h)
	return b
}

// TestDecodeLinear32F: a tight r32g32b32a32_float cube decodes to its stored values.
func TestDecodeLinear32F(t *testing.T) {
	f, ok := Lookup(24)
	if !ok {
		t.Fatal("format 24 not found")
	}
	val := func(x, y, z int) [4]float32 { return [4]float32{float32(x), float32(y), float32(z), 1} }
	var buf []byte
	for z := 0; z < 2; z++ {
		for y := 0; y < 2; y++ {
			for x := 0; x < 2; x++ {
				v := val(x, y, z)
				buf = append(buf, bitsF32(v[0])...)
				buf = append(buf, bitsF32(v[1])...)
				buf = append(buf, bitsF32(v[2])...)
				buf = append(buf, bitsF32(v[3])...)
			}
		}
	}
	got, err := f.DecodeLinear(buf, 2, 2, 2, Tight)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2*2*2*4 {
		t.Fatalf("len %d", len(got))
	}
	i := 0
	for z := 0; z < 2; z++ {
		for y := 0; y < 2; y++ {
			for x := 0; x < 2; x++ {
				v := val(x, y, z)
				for c := range 4 {
					if got[i*4+c] != v[c] {
						t.Fatalf("pixel %d channel %d: %v want %v", i, c, got[i*4+c], v[c])
					}
				}
				i++
			}
		}
	}
}

// TestDecodeLinear16FPitched: a resource-backed r16g16b16a16_float cube with rows pitched to
// 256 bytes decodes with the padding removed.
func TestDecodeLinear16FPitched(t *testing.T) {
	f, ok := Lookup(25)
	if !ok {
		t.Fatal("format 25 not found")
	}
	w, h, d := 10, 2, 2
	row, rows := f.rowBytes(w, h)
	pitch := (row + pitchAlign - 1) / pitchAlign * pitchAlign
	buf := make([]byte, pitch*rows*d)
	val := func(x, y, z int) [4]float32 {
		return [4]float32{float32(x%4) * 0.5, float32(y), float32(z) * 2, 1}
	}
	for z := 0; z < d; z++ {
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				v := val(x, y, z)
				p := (z*rows+y)*pitch + x*f.bytes
				copy(buf[p:p+2], bitsF16(v[0]))
				copy(buf[p+2:p+4], bitsF16(v[1]))
				copy(buf[p+4:p+6], bitsF16(v[2]))
				copy(buf[p+6:p+8], bitsF16(v[3]))
			}
		}
	}
	got, err := f.DecodeLinear(buf, w, h, d, Pitched)
	if err != nil {
		t.Fatal(err)
	}
	i := 0
	for z := 0; z < d; z++ {
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				v := val(x, y, z)
				for c := range 4 {
					if got[i*4+c] != v[c] {
						t.Fatalf("pixel %d channel %d: %v want %v", i, c, got[i*4+c], v[c])
					}
				}
				i++
			}
		}
	}
}

// TestDecodeLinearShort: a short buffer is ErrShortData, tight and pitched.
func TestDecodeLinearShort(t *testing.T) {
	f, _ := Lookup(24)
	if _, err := f.DecodeLinear(make([]byte, 100), 2, 2, 2, Tight); !errors.Is(err, ErrShortData) {
		t.Fatalf("err %v", err)
	}
	f8, _ := Lookup(25)
	if _, err := f8.DecodeLinear(make([]byte, 512), 10, 2, 2, Pitched); !errors.Is(err, ErrShortData) {
		t.Fatalf("err %v", err)
	}
}

// TestDecodeLinearFormat: a format that is not one of the raw 3D cubes is refused, and a
// dimension that is not positive is ErrDimensions.
func TestDecodeLinearFormat(t *testing.T) {
	f, _ := Lookup(0)
	if _, err := f.DecodeLinear(make([]byte, 64), 2, 2, 2, Tight); err == nil {
		t.Fatal("a8 accepted")
	}
	f, _ = Lookup(14) // bc1: compressed, not a raw 3D LUT
	if _, err := f.DecodeLinear(make([]byte, 64), 2, 2, 2, Tight); err == nil {
		t.Fatal("bc1 accepted")
	}
	f24, _ := Lookup(24)
	if _, err := f24.DecodeLinear(nil, 0, 2, 2, Tight); !errors.Is(err, ErrDimensions) {
		t.Fatalf("err %v", err)
	}
}

// TestDecodeLinear8Bit: a tight b8g8r8a8_unorm cube (format 11) decodes to its linear byte
// values over 255, the stored B,G,R,A byte order remapped to R,G,B,A.
func TestDecodeLinear8Bit(t *testing.T) {
	f, ok := Lookup(11)
	if !ok {
		t.Fatal("format 11 not found")
	}
	val := func(x, y, z int) [4]uint8 { return [4]uint8{uint8(x * 85), uint8(y * 85), uint8(z * 85), 255} }
	var buf []byte
	for z := 0; z < 2; z++ {
		for y := 0; y < 2; y++ {
			for x := 0; x < 2; x++ {
				v := val(x, y, z)
				// Stored b8g8r8a8: byte order B, G, R, A.
				buf = append(buf, v[2], v[1], v[0], v[3])
			}
		}
	}
	got, err := f.DecodeLinear(buf, 2, 2, 2, Tight)
	if err != nil {
		t.Fatal(err)
	}
	i := 0
	for z := 0; z < 2; z++ {
		for y := 0; y < 2; y++ {
			for x := 0; x < 2; x++ {
				v := val(x, y, z)
				for c := range 4 {
					if d := got[i*4+c] - float32(v[c])/255; d < -1e-6 || d > 1e-6 {
						t.Fatalf("pixel %d channel %d: %v want %v", i, c, got[i*4+c], float32(v[c])/255)
					}
				}
				i++
			}
		}
	}
}

// TestDecodeLinearMatchesDecode: on values within [0, 1] the raw path and the 8-bit path agree
// within the sRGB rounding.
func TestDecodeLinearMatchesDecode(t *testing.T) {
	f, _ := Lookup(24)
	var buf []byte
	for i := 0; i < 16; i++ {
		v := float32(i) / 15
		buf = append(buf, bitsF32(v)...)
		buf = append(buf, bitsF32(0)...)
		buf = append(buf, bitsF32(0)...)
		buf = append(buf, bitsF32(1)...)
	}
	lin, err := f.DecodeLinear(buf, 4, 1, 1, Tight)
	if err != nil {
		t.Fatal(err)
	}
	img, err := f.Decode(buf, 4, 1, Tight)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 4; i++ {
		want := int(math.Round(srgb(float64(lin[i*4])) * 255))
		if got := int(img.Pix[i*4]); got != want {
			t.Fatalf("pixel %d: %d want %d", i, got, want)
		}
	}
}

// TestDecodeLinearRGB10A2 (LOCAL-CHANGE, onyx fix/hdr-output-lut; infinite-library float3d_test.go): a tight r10g10b10a2_unorm cube (format 29, the rasterizer globals'
// display-output LUTs) decodes each 10-bit channel over 1023, not as four bytes.
func TestDecodeLinearRGB10A2(t *testing.T) {
	f, ok := Lookup(29)
	if !ok {
		t.Fatal("format 29 not found")
	}
	words := []uint32{0, 1023 | 512<<10 | 256<<20 | 3<<30}
	buf := make([]byte, 0, 8)
	for _, w := range words {
		buf = append(buf, byte(w), byte(w>>8), byte(w>>16), byte(w>>24))
	}
	got, err := f.DecodeLinear(buf, 2, 1, 1, Tight)
	if err != nil {
		t.Fatal(err)
	}
	want := []float32{0, 0, 0, 0, 1, 512.0 / 1023, 256.0 / 1023, 1}
	for i := range want {
		if d := got[i] - want[i]; d > 1e-6 || d < -1e-6 {
			t.Fatalf("texel values %v, want %v", got, want)
		}
	}
}