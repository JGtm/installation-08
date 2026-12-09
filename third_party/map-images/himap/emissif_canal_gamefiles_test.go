// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

import (
	"math"
	"path/filepath"
	"testing"
)

// TestEmissifImagesStreetsGamefiles reads Streets' opaque emitters whose picture goes out as a
// plain color image, one material per bitmap of each shader family, and measures what the bitmap's
// channels hold: how much of it is covered by alpha, and how far red and blue stray from green.
// Run once over all 130 of Streets' non-screen opaque emitters (2026-12-01), only two materials
// carried a picture with alpha under 255 on 1% or more of it: 54a851a9 and 5e089d3f, the neon family (fa04e237),
// bitmap 4483f670, whose red and blue (mean 122) are unrelated to the green (16) that family
// reads with red (886634ef: mask = detail.r remapped x macro.g remapped, color =
// lerp(color_black, color_white, detail.g)). Written without its alpha (c6fbbecb), its red and
// blue showed as the shredded signs; only screens (170fd0e8, rgb) are written that way now.
func TestEmissifImagesStreetsGamefiles(t *testing.T) {
	racine, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	mod := filepath.Join(racine, "pc", "levels", "multi", "sgh_streets", "sgh_streets-rtx-new.module")
	mats, _ := CheminsMateriaux(racine, mod)
	idxMat, err := NewModuleIndex(mats...)
	if err != nil {
		t.Fatal(err)
	}
	defer idxMat.Close()
	geo, _ := GeometrySearchPathMonde(racine, mod)
	idxGeo, err := NewModuleIndex(geo...)
	if err != nil {
		t.Fatal(err)
	}
	defer idxGeo.Close()
	ids := []uint32{
		0x004098e6, 0x07bab619, 0x20ffdf61, 0x991e1478, // 3c7906af
		0xfea9f04b, 0xfa2861f2, 0xe764406e, 0x87286270, 0x8cca00dc, // 14f680a0
		0xf810a871, 0x5e089d3f, 0x765714bb, // fa04e237
		0xcd38ee98,             // 25a877f0
		0x67ba900b,             // 6eb5a1b6
		0xb787115e,             // 0bc77efe
		0xda789683, 0xf704b8a3, // 18d8a691
		0x0880cc7f, 0x489735ef, // 170fd0e8
	}
	table, _ := LitMateriaux(idxMat, idxGeo, ids)
	partielles := map[uint32]bool{}
	for _, id := range ids {
		m, ok := table[id]
		if !ok || m.Emissif == nil || m.Emissif.Bitmap == 0 {
			t.Logf("%08x: no emissive picture", id)
			continue
		}
		e := m.Emissif
		img, err := LitBitmap(idxGeo, e.Bitmap, 512)
		if err != nil {
			img, err = LitBitmap(idxMat, e.Bitmap, 512)
		}
		if err != nil {
			t.Logf("%08x shader %08x bitmap %08x: %v", id, m.Shader, e.Bitmap, err)
			continue
		}
		p := img.Image.Pix
		n := len(p) / 4
		var low, sa, sr, sg, sb, drg, dbg, dag float64
		for i := 0; i+3 < len(p); i += 4 {
			r, g, b, a := float64(p[i]), float64(p[i+1]), float64(p[i+2]), float64(p[i+3])
			if a < 255 {
				low++
			}
			sa += a
			sr += r
			sg += g
			sb += b
			drg += math.Abs(r - g)
			dbg += math.Abs(b - g)
			dag += math.Abs(a - g)
		}
		f := float64(n)
		if low > 0 && !e.Ecran {
			partielles[e.Bitmap] = true
		}
		t.Logf("%08x shader %08x ecran %v bitmap %08x srgb %v mono %v: alpha<255 %.0f%% mean a %.0f | mean r %.1f g %.1f b %.1f | |r-g| %.1f |b-g| %.1f |a-g| %.1f",
			id, m.Shader, e.Ecran, e.Bitmap, img.SRGB, img.Monocanal, 100*low/f, sa/f, sr/f, sg/f, sb/f, drg/f, dbg/f, dag/f)
	}
	// 00409872 (3c7906af) has a few such texels too, under 1%.
	if !partielles[0x4483f670] || !partielles[0x00409872] || len(partielles) != 2 {
		t.Fatalf("non-screen pictures with alpha under 255: %v, want 4483f670 and 00409872", partielles)
	}
}
