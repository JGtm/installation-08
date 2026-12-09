// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-12-05.
//
// Package himap — verre_couches.go: the layered transparent shader d6e5b80a (Aquarius's floor
// glass, materials 2a1757f1, 21b70343, 9e7a2eed, ba46a4c9), drawn blended with its layers.
//
// Source, CONFIRMED from DXIL: forward pixel program 45759ee3 of d6e5b80a (libtool `shader
// d6e5b80a -stage pixel`, listing d6e5b80a_45759ee3_pixel.txt, L700-711, L861-877, L2452-2456):
//
//	a     = alpha_map_texture.r at the layer UV (the bitmap's sRGB view: the linear red)
//	dens  = alpha_Density == 0 ? 1 : saturate(alpha_Density x thickness + 0.1)
//	alpha = lerp(a^2, saturate(alpha_Scale x a + alpha_Bias), dens)
//
// written straight (no premultiply) to SV_Target0.w, blend mode 3. No Fresnel term. The thickness
// input is not settled (INFERRED view-space depth behind the glass): only the dens = 1 branch is
// exported exactly, and the coverage is the mean of that alpha over the alpha map (the viewer
// blends the layers at one opacity, as a film's). Unread: the reflection cube 094f29c7 and
// custom_FPower.
package himap

// shadersVerreCouches: the layered transparent shaders whose alpha is the formula above.
var shadersVerreCouches = map[uint32]bool{
	0xd6e5b80a: true,
}

// verreCouchesParNoms reads a d6e5b80a material's alpha recipe; nil for any other shader, or one
// whose parameters or alpha map the material does not carry.
func verreCouchesParNoms(shader uint32, params ParametresShader, pp postprocessLu) *AlphaFilm {
	if !shadersVerreCouches[shader] {
		return nil
	}
	return lisAlphaFilm(params, pp)
}

// couvertureVerreCouches is the mean of the layered glass's alpha (dens = 1) over its alpha map
// `t`, whose red is decoded from sRGB to linear as the game samples it; ok false for an image
// that did not load.
func couvertureVerreCouches(a AlphaFilm, t Texture) (float64, bool) {
	if t.Image == nil || len(t.Image.Pix) < 4 {
		return 0, false
	}
	var s float64
	n := len(t.Image.Pix) / 4
	for i := 0; i < n; i++ {
		s += a.alpha(float64(srgbVersLineaire(t.Image.Pix[4*i])))
	}
	return s / float64(n), true
}

// VerreCouchesExtras is the GLB's `extras.verreCouches` of a d6e5b80a material: its alpha scalars,
// read per material (the viewer logs a nonzero density, whose thickness term is not drawn).
type VerreCouchesExtras struct {
	AlphaScale   float32 `json:"alphaScale"`
	AlphaBias    float32 `json:"alphaBias"`
	AlphaDensity float32 `json:"alphaDensity"`
}

func (a AlphaFilm) extrasVerre() VerreCouchesExtras {
	return VerreCouchesExtras{AlphaScale: a.Echelle, AlphaBias: a.Biais, AlphaDensity: a.Densite}
}
