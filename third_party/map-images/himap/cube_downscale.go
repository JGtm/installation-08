// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/cube_downscale.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — cube_downscale.go: bounding a reflection probe's published size when a level
// ships many of them (glb_reflection.go's levelupReflections array, one probe per ReflectionProbe
// instead of the first pass's single nearest one).
package himap

import (
	"image"
	"image/color"
)

// downscaleNRGBA halves img until both sides are at most maxSide, box-filtering 2x2 blocks (a
// trailing odd row/column repeats its last pixel, same as a cube face's 1x1 mip tail). maxSide <= 0
// or an image already within it returns img unchanged (no copy).
func downscaleNRGBA(img *image.NRGBA, maxSide int) *image.NRGBA {
	if maxSide <= 0 {
		return img
	}
	for img.Rect.Dx() > maxSide || img.Rect.Dy() > maxSide {
		img = halveNRGBA(img)
	}
	return img
}

// halveNRGBA box-filters img to half its size (rounded up), one 2x2 block averaged per output
// pixel; an odd trailing row or column samples its last source pixel twice.
func halveNRGBA(img *image.NRGBA) *image.NRGBA {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	ow, oh := max(w/2, 1), max(h/2, 1)
	out := image.NewNRGBA(image.Rect(0, 0, ow, oh))
	at := func(x, y int) (int, int, int, int) {
		x, y = min(x, w-1), min(y, h-1)
		c := img.NRGBAAt(x, y)
		return int(c.R), int(c.G), int(c.B), int(c.A)
	}
	for y := 0; y < oh; y++ {
		for x := 0; x < ow; x++ {
			r0, g0, b0, a0 := at(x*2, y*2)
			r1, g1, b1, a1 := at(x*2+1, y*2)
			r2, g2, b2, a2 := at(x*2, y*2+1)
			r3, g3, b3, a3 := at(x*2+1, y*2+1)
			out.SetNRGBA(x, y, color.NRGBA{
				R: uint8((r0 + r1 + r2 + r3 + 2) / 4), G: uint8((g0 + g1 + g2 + g3 + 2) / 4),
				B: uint8((b0 + b1 + b2 + b3 + 2) / 4), A: uint8((a0 + a1 + a2 + a3 + 2) / 4),
			})
		}
	}
	return out
}
