// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): decal.go's masked decals (Library decal-25144b6b-dxil.md).
package himap

import (
	"encoding/binary"
	"image"
	"math"
	"testing"
)

// TestMasqueDecalDuShader: a traced masked decal shader gives the bitmap bound at
// macro_mask_map_texture and its decal_opacity; an untraced shader, or one without the mask, nothing.
func TestMasqueDecalDuShader(t *testing.T) {
	constantes := make([]byte, 32)
	binary.LittleEndian.PutUint32(constantes[28:], math.Float32bits(0.75))
	pp := postprocessLu{textures: map[int]uint32{0: 0xcfb94e0f, 36: 0xbbd52891, 64: 0x00002520}, constantes: constantes}
	params := ParametresShader{paramMasqueDecal: 0, paramOpaciteDecal: 28, 0x255bb2ea: 36, 0x82303557: 64, 0x1c9d6a2a: 16}

	masque, opacite := masqueDecalDuShader(0x25144b6b, params, pp)
	if masque != 0xcfb94e0f || opacite == nil || *opacite != 0.75 {
		t.Fatalf("25144b6b: mask %08x opacity %v, want cfb94e0f 0.75", masque, opacite)
	}
	if masque, _ := masqueDecalDuShader(0x6c9041ff, params, pp); masque != 0 {
		t.Errorf("untraced shader 6c9041ff: mask %08x, want none", masque)
	}
	sans := ParametresShader{0x82303557: 64}
	if masque, opacite := masqueDecalDuShader(0x25144b6b, sans, pp); masque != 0 || opacite != nil {
		t.Errorf("no mask declared: mask %08x opacity %v, want none", masque, opacite)
	}
	sansOpacite := ParametresShader{paramMasqueDecal: 0}
	if masque, opacite := masqueDecalDuShader(0x25144b6b, sansOpacite, pp); masque != 0xcfb94e0f || opacite != nil {
		t.Errorf("no opacity declared: mask %08x opacity %v, want cfb94e0f and none", masque, opacite)
	}
}

// TestMasqueDecal: the mask image is the bitmap's red in R, G and B, opaque, decoded from sRGB when
// the bitmap is.
func TestMasqueDecal(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	copy(img.Pix, []byte{255, 10, 20, 0, 128, 200, 30, 7})
	lin := masqueDecal(Texture{Image: img})
	if got := lin.Pix; got[0] != 255 || got[1] != 255 || got[2] != 255 || got[3] != 255 || got[4] != 128 || got[5] != 128 || got[7] != 255 {
		t.Fatalf("linear mask: %v", got)
	}
	srgb := masqueDecal(Texture{Image: img, SRGB: true})
	// sRGB 128 is about 0.216 linear: 55.
	if v := srgb.Pix[4]; v < 54 || v > 56 || srgb.Pix[0] != 255 {
		t.Fatalf("sRGB mask: %v", srgb.Pix)
	}
}
