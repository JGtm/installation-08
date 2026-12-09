// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-29.

// Package himap — glb_reflection_hdr.go: a reflection probe's six faces in LINEAR light, published
// beside the tone-mapped PNG strip (glb_reflection.go).
//
// WHY. The probes are BC6H (linear light, values above 1). The PNG strip is tone mapped on the
// cube's own white point (cube_faces.go, bitmapdecode.ToneMapShared) and the white point is not
// kept, so the viewer cannot recover the light: it lit with the tone-mapped image as if it were
// radiance. Since the sun and the baked light moved to the game's units (onyx 6bc4a85c), that left
// the reflections near black beside them (Streets, 2026-11-29: every map surface forced to a
// mirror went black, while the strips plainly hold the plaza's neon). The linear faces carry the
// game's own values, the same units as the baked irradiance the GLB already carries raw
// (glb_sondes.go, R11G11B10 as the game stores it).
//
// FORMAT. `levelupReflections[i].hdr` = {"bufferView": v, "size": s, "format": "rgba16f",
// "max": m}: the buffer view holds the six faces stacked vertically in three.js's cube order
// (+X -X +Y -Y +Z -Z, cube_remap.go's threeFaceOrder and threeFaceRotate, the PNG strip's own
// order), each s x s texels, row-major, 4 IEEE half floats per texel (RGBA, little-endian, alpha 1).
// `max` is the largest RGB value of the six faces (the tone map's white point before its floor
// at 1), for the record. Absent when the probe's source was not HDR or a face is missing or of
// another size; the viewer then keeps the PNG strip.
package himap

import (
	"encoding/binary"
	"math"
)

// FaceLineaire is one cube face in linear light: W x H texels, RGBA float32 row-major (alpha as decoded).
type FaceLineaire struct {
	W, H int
	Pix  []float32
}

// reduit halves f (2x2 box average, an odd trailing row or column repeated, as halveNRGBA does)
// until both sides are at most maxSide; maxSide <= 0 or a face already within it returns f.
func (f *FaceLineaire) reduit(maxSide int) *FaceLineaire {
	if maxSide <= 0 {
		return f
	}
	for f.W > maxSide || f.H > maxSide {
		f = f.moitie()
	}
	return f
}

func (f *FaceLineaire) moitie() *FaceLineaire {
	ow, oh := max(f.W/2, 1), max(f.H/2, 1)
	out := &FaceLineaire{W: ow, H: oh, Pix: make([]float32, ow*oh*4)}
	at := func(x, y, c int) float32 {
		x, y = min(x, f.W-1), min(y, f.H-1)
		return f.Pix[(y*f.W+x)*4+c]
	}
	for y := 0; y < oh; y++ {
		for x := 0; x < ow; x++ {
			for c := 0; c < 4; c++ {
				out.Pix[(y*ow+x)*4+c] = (at(x*2, y*2, c) + at(x*2+1, y*2, c) + at(x*2, y*2+1, c) + at(x*2+1, y*2+1, c)) / 4
			}
		}
	}
	return out
}

// tourne turns f clockwise by n quarter-turns, as rotate90CW does an NRGBA face.
func (f *FaceLineaire) tourne(n int) *FaceLineaire {
	n = ((n % 4) + 4) % 4
	for ; n > 0; n-- {
		out := &FaceLineaire{W: f.H, H: f.W, Pix: make([]float32, len(f.Pix))}
		for y := 0; y < f.H; y++ {
			for x := 0; x < f.W; x++ {
				// out(x', y') with x' = h-1-y, y' = x (rotate90Once).
				copy(out.Pix[(x*out.W+(f.H-1-y))*4:][:4], f.Pix[(y*f.W+x)*4:][:4])
			}
		}
		f = out
	}
	return f
}

// faceLineairesThree reorders and rotates the raw faces into three.js's order (remapToThree's
// tables); nil when a face is missing or the six are not one square size.
func faceLineairesThree(raw [CubeFaceCount]*FaceLineaire) ([CubeFaceCount]*FaceLineaire, int) {
	var out [CubeFaceCount]*FaceLineaire
	size := 0
	for slot, r := range threeFaceOrder {
		f := raw[r]
		if f == nil || f.W != f.H || len(f.Pix) != f.W*f.H*4 {
			return out, 0
		}
		f = f.tourne(threeFaceRotate[slot])
		if size == 0 {
			size = f.W
		} else if f.W != size {
			return out, 0
		}
		out[slot] = f
	}
	return out, size
}

// ajouteFacesLineaires writes the probe's linear faces into the buffer (this file's FORMAT) and
// returns the `hdr` entry; nil when the probe has no usable linear faces.
func ajouteFacesLineaires(doc *gltfDoc, bin *tamponGLB, raw [CubeFaceCount]*FaceLineaire) map[string]any {
	faces, size := faceLineairesThree(raw)
	if size == 0 {
		return nil
	}
	data := make([]byte, 0, CubeFaceCount*size*size*8)
	peak := 0.0
	var h [2]byte
	for _, f := range faces {
		for i, v := range f.Pix {
			if i%4 == 3 {
				v = 1
			} else if s := sainLineaire(v); s > peak {
				peak = s
			}
			binary.LittleEndian.PutUint16(h[:], demiFlottant(float32(sainLineaire(v))))
			data = append(data, h[0], h[1])
		}
	}
	bin.aligne4()
	off := bin.Len()
	bin.ajoute(data)
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: off, ByteLength: len(data)})
	return map[string]any{"bufferView": len(doc.BufferViews) - 1, "size": size, "format": "rgba16f", "max": peak}
}

// sainLineaire: a finite, non-negative value (NaN and negatives to 0, past the half range to its max).
func sainLineaire(v float32) float64 {
	f := float64(v)
	if math.IsNaN(f) || f < 0 {
		return 0
	}
	return min(f, 65504)
}

// demiFlottant converts v to an IEEE 754 half float (round to nearest even, subnormals kept).
func demiFlottant(v float32) uint16 {
	b := math.Float32bits(v)
	sign := uint16(b>>16) & 0x8000
	exp := int((b>>23)&0xff) - 127 + 15
	mant := b & 0x7fffff
	switch {
	case exp >= 31:
		return sign | 0x7bff // clamp to the largest finite half
	case exp <= 0:
		if exp < -10 {
			return sign
		}
		mant |= 0x800000
		shift := uint32(14 - exp)
		half := mant >> shift
		rem := mant & ((1 << shift) - 1)
		mid := uint32(1) << (shift - 1)
		if rem > mid || (rem == mid && half&1 == 1) {
			half++
		}
		return sign | uint16(half)
	}
	half := uint32(exp)<<10 | mant>>13
	rem := mant & 0x1fff
	if rem > 0x1000 || (rem == 0x1000 && half&1 == 1) {
		half++
	}
	if half >= 0x7c00 {
		return sign | 0x7bff
	}
	return sign | uint16(half)
}
