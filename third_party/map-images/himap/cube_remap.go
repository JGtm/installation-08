// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/cube_remap.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — cube_remap.go: Halo's raw cube bitmap faces (cube_faces.go), reordered and
// rotated into three.js's own cube face convention (+X -X +Y -Y +Z -Z) so the viewer stays a dumb
// unpacker (viewer3d.js's cubeFacesFromStrip just slices the strip into six squares).
//
// DERIVATION. The exporter's own, established Halo->glTF axis conversion (glb.go's ecritPositions:
// gltf (x, y, z) = Halo (x, z, -y), Halo being Z-up and glTF/three Y-up) is the one and only
// conversion this codebase uses for Halo world data. Raw face 0 and 1 are confirmed a pair:
// face 0's bytes are identical under both layout hypotheses cube_faces.go's header describes (mip
// 0 of face 0 sits at offset 0 either way), so it is ground truth unaffected by the mip-major bug,
// and face 1 reads as its natural opposite. Which of the two remaining raw pairs (2,3) or (4,5) is
// the vertical (ceiling/floor) one was wrongly read before the mip-major fix (the bug's own
// tiling artifact happened to sit in what is now known to be the wrong pair, and the pre-fix
// pixels of 2/3 looked, by coincidence, like a ceiling and a floor). After the fix
// (sonde_reflection_seams_gamefiles_test.go, Recharge probe b0729f72): raw faces 0, 1, 2 and 3 all
// show a one-point-perspective hallway (the look of a "side" face down a corridor); raw faces 4 and
// 5 do not — each is a close, largely featureless surface (4: dark with a few near-vertical beam
// silhouettes and a lit grate strip; 5: a smooth dark panel with a single diagonal specular streak,
// the signature of a reflective floor catching a light at a grazing angle) — the opposite pairing
// from the pre-fix read. threeFaceOrder below reflects this: raw 4/5 are the vertical pair (Halo's
// up/down, i.e. glTF/three Y, per ecritPositions), raw 2/3 join 0/1 as the four horizontal faces
// (glTF/three X and Z). Floor vs. ceiling for 4/5, and the compass direction of every side face, are
// NOT independently confirmed (would need a reference in-game camera angle at the probe's position,
// not available this pass) — only that this pairing, not the other, produced a seam-coherent net
// (next paragraph); 4 is called +Y (ceiling) and 5 -Y (floor) for the reason above, and 2/3 are
// assigned +Z/-Z in raw index order, an arbitrary but recorded choice.
//
// SEAMS CHECK (sonde_reflection_seams_gamefiles_test.go, two candidate nets built from the
// corrected decode and read by eye: %TEMP%\infinite-library-dxc\reflections\sgh_blueprint_cross.png,
// the pairing below, vs. sgh_blueprint_cross_altpairing.png, the pre-fix pairing kept for
// comparison): the pre-fix pairing (2/3 vertical) puts two of the four hallway faces in the top/
// bottom caps, where they do not belong (a corridor view is not what a ceiling or floor capture
// looks like); the pairing below puts the two featureless faces there instead, which is the
// internally consistent reading. No rotation was applied to any face for this check and none
// shows the tell a wrong rotation would (a hallway running vertically, a cap reading as a side
// view); threeFaceRotate is therefore all zeros — not a placeholder, the measured result for this
// probe. docs/SOLVED.md "Reflection cube maps" has the full verdict and what is still open.
package himap

import "image"

// threeFaceOrder gives, for each three.js cube-face slot in its own order (+X -X +Y -Y +Z -Z,
// output index 0..5), the raw cube_faces.go face index to draw there (this file's header).
var threeFaceOrder = [CubeFaceCount]int{0, 1, 4, 5, 2, 3}

// threeFaceRotate is, for each three.js slot (same order as threeFaceOrder), the clockwise
// quarter-turns applied to the raw face drawn there. All zero: the seams check (header) found
// every face already upright.
var threeFaceRotate = [CubeFaceCount]int{0, 0, 0, 0, 0, 0}

// remapToThree returns the six faces in three.js's cube order (threeFaceOrder), each rotated per
// threeFaceRotate. A nil raw face stays nil (stackFaces already tolerates that: left black, not an
// error).
func remapToThree(faces [CubeFaceCount]*image.NRGBA) [CubeFaceCount]*image.NRGBA {
	var out [CubeFaceCount]*image.NRGBA
	for slot, raw := range threeFaceOrder {
		f := faces[raw]
		if f == nil {
			continue
		}
		out[slot] = rotate90CW(f, threeFaceRotate[slot])
	}
	return out
}

// rotate90CW turns img clockwise by n quarter-turns (n mod 4; 0 returns img unchanged, no copy).
func rotate90CW(img *image.NRGBA, n int) *image.NRGBA {
	n = ((n % 4) + 4) % 4
	for ; n > 0; n-- {
		img = rotate90Once(img)
	}
	return img
}

// rotate90Once turns img 90 degrees clockwise: out(x, y) = in(y, h-1-x).
func rotate90Once(img *image.NRGBA) *image.NRGBA {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	out := image.NewNRGBA(image.Rect(0, 0, h, w))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			out.SetNRGBA(h-1-y, x, img.NRGBAAt(x, y))
		}
	}
	return out
}
