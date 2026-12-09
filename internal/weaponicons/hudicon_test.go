// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"image"
	"testing"
)

// TestHUDPair — the pair shares the union crop of the two shapes, the line keeps the contour's
// alpha, the body is the fill's alpha times the inverted blue ramp, and the fill is its alpha alone.
func TestHUDPair(t *testing.T) {
	r := image.Rect(0, 0, 6, 5)
	line, fill := image.NewNRGBA(r), image.NewNRGBA(r)
	set := func(img *image.NRGBA, x, y int, b, a uint8) {
		o := img.PixOffset(x, y)
		img.Pix[o], img.Pix[o+2], img.Pix[o+3] = 255, b, a
	}
	// The line art spans x 1..3, y 1; the fill x 2..4, y 1..3 (a wider, taller box).
	for x := 1; x <= 3; x++ {
		set(line, x, 1, 200, 230)
	}
	for y := 1; y <= 3; y++ {
		for x := 2; x <= 4; x++ {
			set(fill, x, y, uint8(255-y*60), 255)
		}
	}
	l, b, f, ok := hudPair(line, fill)
	if !ok {
		t.Fatal("no pair")
	}
	if l.Bounds() != image.Rect(0, 0, 4, 3) || b.Bounds() != l.Bounds() || f.Bounds() != l.Bounds() {
		t.Fatalf("crop %v / %v, want the 4x3 union", l.Bounds(), b.Bounds())
	}
	alpha := func(img *image.NRGBA, x, y int) uint8 { return img.Pix[img.PixOffset(x, y)+3] }
	if alpha(l, 0, 0) != 230 || alpha(l, 3, 0) != 0 {
		t.Errorf("line alpha %d %d, want 230 0", alpha(l, 0, 0), alpha(l, 3, 0))
	}
	// Body rows y 1, 2, 3 of the source: B 195, 135, 75 -> alpha 60, 120, 180.
	for i, want := range []uint8{60, 120, 180} {
		if got := alpha(b, 1, i); got != want {
			t.Errorf("body row %d alpha %d, want %d", i, got, want)
		}
	}
	if alpha(b, 0, 0) != 0 {
		t.Error("body outside the fill is not empty")
	}
	// The fill: the shape whole, whatever its blue (#f15a5ec0, Cur 0 and Edge 0).
	for i := range 3 {
		if got := alpha(f, 1, i); got != 255 {
			t.Errorf("fill row %d alpha %d, want 255", i, got)
		}
	}
	if alpha(f, 0, 0) != 0 {
		t.Error("fill outside the shape is not empty")
	}
	if _, _, _, ok := hudPair(line, image.NewNRGBA(image.Rect(0, 0, 3, 3))); ok {
		t.Error("a size mismatch made a pair")
	}
}
