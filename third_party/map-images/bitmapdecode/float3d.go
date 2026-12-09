// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package bitmapdecode

// The 3D raw levels of the color-grade LUTs (a `bitm` whose first record is a cube of texels):
// r32g32b32a32_float (format 24), r16g16b16a16_float (format 25) and the 8-bit unorm cubes
// b8g8r8a8_unorm (format 11) / b8g8r8x8_unorm (format 10). DecodeLinear reads them to their linear
// RGBA values without the tone map Decode applies, so a caller can apply the game's own grading
// formula to them (himap's LUT strip encodes them on a white point of 1). The unorm 8-bit cubes
// store their linear value per byte (0-255 -> 0-1); a `unorm` format is not sRGB-encoded, so the
// byte over 255 is the linear value.

import (
	"encoding/binary"
	"fmt"
	"math"

	"github.com/woozymasta/bcn"
)

// LevelSize3D is the byte size of a w x h x d level laid out tight.
func (f Format) LevelSize3D(w, h, d int) int { return f.LevelSize(w, h) * d }

// PitchedSize3D is the byte size of a w x h x d level whose rows are padded to 256 bytes, each
// slice's rows.
func (f Format) PitchedSize3D(w, h, d int) int {
	row, rows := f.rowBytes(w, h)
	return (row + pitchAlign - 1) / pitchAlign * pitchAlign * rows * d
}

// ResourceLayout3D is the layout of a w x h x d level stored alone in a resource entry of n bytes
// (ResourceLayout, in 3D).
func (f Format) ResourceLayout3D(n, w, h, d int) Layout {
	if p := f.PitchedSize3D(w, h, d); p != f.LevelSize3D(w, h, d) && n >= p {
		return Pitched
	}
	return Tight
}

// tight3D packs a w x h x d level's slices, each with its rows packed, or ErrShortData.
func (f Format) tight3D(data []byte, w, h, d int, l Layout) ([]byte, error) {
	slice := f.LevelSize(w, h)
	size := slice * d
	if l == Tight {
		if len(data) < size {
			return nil, fmt.Errorf("%w: %d bytes for a %dx%dx%d %s level of %d",
				ErrShortData, len(data), w, h, d, f.Name, size)
		}
		return data[:size], nil
	}
	row, rows := f.rowBytes(w, h)
	pitch := (row + pitchAlign - 1) / pitchAlign * pitchAlign
	if need := pitch * rows * d; len(data) < need {
		return nil, fmt.Errorf("%w: %d bytes for a %dx%dx%d %s level of %d (rows pitched to %d)",
			ErrShortData, len(data), w, h, d, f.Name, need, pitch)
	}
	if pitch == row {
		return data[:size], nil
	}
	out := make([]byte, size)
	for z := 0; z < d; z++ {
		src, dst := data[z*pitch*rows:], out[z*slice:]
		for y := 0; y < rows; y++ {
			copy(dst[y*row:(y+1)*row], src[y*pitch:y*pitch+row])
		}
	}
	return out, nil
}

// DecodeLinear decodes one w x h x d level of a raw 3D format (24 r32g32b32a32_float,
// 25 r16g16b16a16_float, 10 b8g8r8x8_unorm, 11 b8g8r8a8_unorm) to its linear RGBA values:
// w*h*d*4 float32, in storage order (slices one after the other), no tone mapping. A format that
// is not one of the four is an error.
func (f Format) DecodeLinear(data []byte, w, h, d int, l Layout) ([]float32, error) {
	if w <= 0 || h <= 0 || d <= 0 {
		return nil, fmt.Errorf("%w: %dx%dx%d", ErrDimensions, w, h, d)
	}
	unorm8 := f.k == viaBCn && f.bytes == 4 && !f.compressed && !f.mono
	isFloat := f.k == viaRaw && (f.bytes == 16 || f.bytes == 8)
	if !unorm8 && !isFloat {
		return nil, fmt.Errorf("bitmapdecode: %s is not a raw 3D format", f.Name)
	}
	px, err := f.tight3D(data, w, h, d, l)
	if err != nil {
		return nil, err
	}
	hdr := make([]float32, w*h*d*4)
	for i := range w * h * d {
		p := px[i*f.bytes : (i+1)*f.bytes]
		// LOCAL-CHANGE (onyx, fix/hdr-output-lut; infinite-library float3d.go): r10g10b10a2_unorm
		// (format 29, the rasterizer globals' display-output cubes) was read as b8g8r8a8. R in bits
		// 0-9, G 10-19, B 20-29, A 30-31, each over its own maximum.
		if unorm8 && f.bc == bcn.FormatRGB10A2 {
			v := binary.LittleEndian.Uint32(p)
			hdr[i*4], hdr[i*4+1], hdr[i*4+2], hdr[i*4+3] =
				float32(v&1023)/1023, float32((v>>10)&1023)/1023, float32((v>>20)&1023)/1023, float32(v>>30)/3
			continue
		}
		if unorm8 {
			// Stored b8g8r8a8: byte 0 is B, byte 1 is G, byte 2 is R, byte 3 is A.
			hdr[i*4], hdr[i*4+1], hdr[i*4+2], hdr[i*4+3] =
				float32(p[2])/255, float32(p[1])/255, float32(p[0])/255, float32(p[3])/255
			continue
		}
		for c := range 4 {
			if f.bytes == 16 {
				hdr[i*4+c] = math.Float32frombits(binary.LittleEndian.Uint32(p[c*4:]))
			} else {
				hdr[i*4+c] = halfToFloat(binary.LittleEndian.Uint16(p[c*2:]))
			}
		}
	}
	return hdr, nil
}
