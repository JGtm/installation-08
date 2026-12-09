// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library (85a64c2).

package himap

import (
	"image"
	"image/color"
	"testing"
)

// markedFace returns a size x size NRGBA image with a distinct marker pixel near its top-left
// corner (bg everywhere else), so a rotation shows up as the marker moving to a different corner.
func markedFace(size int, bg, marker color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			img.SetNRGBA(x, y, bg)
		}
	}
	img.SetNRGBA(0, 0, marker)
	return img
}

// TestRotate90OnceMovesCorner: a clockwise quarter turn carries a top-left marker to the top-right.
func TestRotate90OnceMovesCorner(t *testing.T) {
	marker := color.NRGBA{255, 0, 0, 255}
	bg := color.NRGBA{0, 0, 0, 255}
	f := markedFace(4, bg, marker)
	out := rotate90Once(f)
	if out.Rect.Dx() != 4 || out.Rect.Dy() != 4 {
		t.Fatalf("rotated size: %v", out.Rect)
	}
	if got := out.NRGBAAt(3, 0); got != marker {
		t.Fatalf("marker at (3,0): %v, want %v", got, marker)
	}
	if got := out.NRGBAAt(0, 0); got != bg {
		t.Fatalf("marker leaked to (0,0): %v", got)
	}
}

// TestRotate90CWFourTurnsIsIdentity: four quarter turns return to the original pixel layout.
func TestRotate90CWFourTurnsIsIdentity(t *testing.T) {
	marker := color.NRGBA{255, 0, 0, 255}
	bg := color.NRGBA{0, 0, 0, 255}
	f := markedFace(5, bg, marker)
	out := rotate90CW(f, 4)
	if got := out.NRGBAAt(0, 0); got != marker {
		t.Fatalf("after 4 turns: marker at (0,0) = %v, want %v", got, marker)
	}
}

// TestRotate90CWZeroIsUnchanged: zero turns is the identity (and returns the same image, no copy).
func TestRotate90CWZeroIsUnchanged(t *testing.T) {
	f := markedFace(3, color.NRGBA{1, 2, 3, 255}, color.NRGBA{255, 255, 255, 255})
	if out := rotate90CW(f, 0); out != f {
		t.Fatalf("rotate90CW(f, 0) copied instead of returning f unchanged")
	}
}

// TestRemapToThreeAppliesConfiguredRotation: remapToThree rotates the raw face drawn into each
// three.js slot by threeFaceRotate[slot] (same marker color on every raw face isolates rotation
// from threeFaceOrder's permutation, which TestRemapToThreeAppliesConfiguredOrder covers).
func TestRemapToThreeAppliesConfiguredRotation(t *testing.T) {
	old := threeFaceRotate
	defer func() { threeFaceRotate = old }()
	threeFaceRotate = [CubeFaceCount]int{1, 0, 2, 0, 0, 3}

	marker := color.NRGBA{255, 0, 0, 255}
	bg := color.NRGBA{0, 0, 0, 255}
	var faces [CubeFaceCount]*image.NRGBA
	for i := range faces {
		faces[i] = markedFace(4, bg, marker)
	}
	out := remapToThree(faces)

	// Face 0: one clockwise turn, top-left marker -> top-right.
	if got := out[0].NRGBAAt(3, 0); got != marker {
		t.Fatalf("face 0 (1 turn): marker at (3,0) = %v", got)
	}
	// Face 1: no turn, marker stays top-left.
	if got := out[1].NRGBAAt(0, 0); got != marker {
		t.Fatalf("face 1 (0 turns): marker at (0,0) = %v", got)
	}
	// Face 2: two turns, top-left -> bottom-right.
	if got := out[2].NRGBAAt(3, 3); got != marker {
		t.Fatalf("face 2 (2 turns): marker at (3,3) = %v", got)
	}
	// Face 5: three clockwise turns, top-left -> bottom-left.
	if got := out[5].NRGBAAt(0, 3); got != marker {
		t.Fatalf("face 5 (3 turns): marker at (0,3) = %v", got)
	}
}

// TestRemapToThreeNilFaceStaysNil: a missing raw face stays nil (stackFaces leaves it black).
func TestRemapToThreeNilFaceStaysNil(t *testing.T) {
	var faces [CubeFaceCount]*image.NRGBA
	faces[0] = markedFace(2, color.NRGBA{0, 0, 0, 255}, color.NRGBA{9, 9, 9, 255})
	out := remapToThree(faces)
	for i := 1; i < CubeFaceCount; i++ {
		if out[i] != nil {
			t.Fatalf("face %d: expected nil, got an image", i)
		}
	}
	if out[0] == nil {
		t.Fatalf("face 0: expected an image, got nil")
	}
}

// TestRemapToThreeAppliesConfiguredOrder: remapToThree draws threeFaceOrder[slot]'s raw face into
// each three.js slot (cube_remap.go's header: raw 4/5 are the vertical pair, 2/3 join 0/1 as the
// four side faces — not the identity order a corrupted pre-fix read once suggested).
func TestRemapToThreeAppliesConfiguredOrder(t *testing.T) {
	old := threeFaceRotate
	defer func() { threeFaceRotate = old }()
	threeFaceRotate = [CubeFaceCount]int{0, 0, 0, 0, 0, 0}

	bg := color.NRGBA{0, 0, 0, 255}
	var faces [CubeFaceCount]*image.NRGBA
	colors := [CubeFaceCount]color.NRGBA{
		{10, 0, 0, 255}, {20, 0, 0, 255}, {30, 0, 0, 255},
		{40, 0, 0, 255}, {50, 0, 0, 255}, {60, 0, 0, 255},
	}
	for i, c := range colors {
		faces[i] = markedFace(4, bg, c)
	}
	out := remapToThree(faces)
	for slot, raw := range threeFaceOrder {
		if got := out[slot].NRGBAAt(0, 0); got != colors[raw] {
			t.Fatalf("slot %d: marker %v, want raw face %d's %v", slot, got, raw, colors[raw])
		}
	}
}
