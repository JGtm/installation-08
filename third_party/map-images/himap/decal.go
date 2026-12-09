// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library e8d3c15
// (mapextractor/internal/himap/decal.go), the map decals of the decal-sheet shader family.
//
// A material is a decal when its blend mode carries a decal rank: decal_alpha_blend 19, decal
// opaque 23, and the two ambient-occlusion decals 68 and 69 (materiaux.go). Most decals of the
// sheet family bind two textures: a sheet at postprocess slot 0 (parameter d6525f64) and a normal
// map at slot 8 (parameter 2b21cf71). Measured on the weapons' sheets (the Library's
// textures/decal.go, 2026-11-21): the sheet's green is the print, its red picks the print's color
// among the three colors the shader declares (28c26e46 at constant byte 16, 82fddefd at 32,
// 36d93c3d at 48; red 1 takes the first, 0.5 the second, 0 the third). A colored sheet is baked
// into a base-color map with its coverage in alpha and drawn blended over the surface beneath
// (the viewer's decal material), its normal map beside it.
//
// The family's shader that declares no color only changes the relief and finish of the surface
// beneath: a glTF material does not compose onto another, so it is left out of the export
// (SansDessin). A layered decal of the alpha-blended rank with a color layer is drawn blended from
// its color map's alpha (decalCouches). A decal of another shader family that carries a color of
// its own (a hard surface, an emission, a stencil color, a cut mask) keeps the drawing it had. One that carries
// none of them (the ambient-occlusion decals, Library 806f8cf's grey slabs) is left out too: the
// engine composites it over the surface beneath (it darkens it), a glTF material cannot, and
// drawn opaque it is a flat grey rectangle.
package himap

import (
	"image"
	"math"
)

// The decal-sheet family's parameters.
const (
	paramDecalSheet  = 0xd6525f64
	paramDecalNormal = 0x2b21cf71
)

// couleursDecal: the sheet family's three print colors, for red 1, 0.5 and 0.
var couleursDecal = [3]uint32{0x28c26e46, 0x82fddefd, 0x36d93c3d}

// Decal is what a sheet-family decal material draws; nil for any other material.
type Decal struct {
	// Feuille: the decal sheet (postprocess slot 0); 0 with no sheet bound.
	Feuille uint32
	// Normale: the decal's normal map (postprocess slot 8); 0 when unread.
	Normale uint32
	// Couleurs: the three linear print colors, for red 1, 0.5 and 0.
	Couleurs [3][3]float32
	// Coloree: false for a decal with no color (relief only), left out of the export.
	Coloree bool
}

// estDecal reports whether the blend mode carries a decal rank.
func (m ModeMelange) estDecal() bool {
	switch m {
	case melangeDecalAlpha, melangeDecalOpaque, melangeDecalAoOpaque, melangeDecalAoAlpha:
		return true
	}
	return false
}

// estFeuilleDecal reports whether a shader is of the decal-sheet family and, if so, whether it
// declares the print's three colors.
func estFeuilleDecal(params ParametresShader) (feuille, coloree bool) {
	if params == nil {
		return false, false
	}
	_, a := params[paramDecalSheet]
	_, b := params[paramDecalNormal]
	if !a || !b {
		return false, false
	}
	for _, h := range couleursDecal {
		if _, ok := params[h]; !ok {
			return true, false
		}
	}
	return true, true
}

// decalDuShader classifies a decal material of the sheet family; nil for another shader.
func decalDuShader(params ParametresShader, pp postprocessLu) *Decal {
	feuille, coloree := estFeuilleDecal(params)
	if !feuille {
		return nil
	}
	d := &Decal{Coloree: coloree}
	if o, ok := params[paramDecalSheet]; ok {
		d.Feuille = pp.textures[o]
	}
	if o, ok := params[paramDecalNormal]; ok {
		d.Normale = pp.textures[o]
	}
	if coloree {
		c := lecteurConstantes(pp.constantes)
		for k, h := range couleursDecal {
			d.Couleurs[k] = c.rgb(params[h])
		}
	}
	return d
}

// Layered decals with a coverage mask: out.a = color_map.a x macro_mask_map_texture.r x
// decal_opacity, the mask sampled at raw TEXCOORD0 (no transform), color = decal_tint_color x
// color_map.rgb, straight alpha (Library decal-25144b6b-dxil.md, CONFIRMED from DXIL, pixel
// program a90f079f, entry 0; Live Fire's Academy poster mat_c819f027, whose 1x1 white color map
// and full coverage drew a dark rectangle). Only the shaders whose program is traced
// (entry-0 DXIL, CONFIRMED by the decoder 2026-12-01): 47b5f7e5 (pixel program bb1066c3, the same
// coverage, no tint: Live Fire's mud boot prints 04f35226, b38ac990, b45892f1, whose all-opaque
// color map drew brown squares), and e7c923fb, 6c9041ff, 9b2a48b0, c631cc1b, b0f56e14 and
// 177ed750 (Recharge's blue stripe), which differ from 25144b6b only by a normal or control map,
// one render target (b0f56e14) or a static metallic switch (177ed750). Left out on purpose:
// 1cee7bc6, 9351ed45, 98a83ad3 and f3a0d39e are two-layer decals (mask.g blends a second color
// map and layer2_decal_tint_color 0x38a8da3b, alpha from the mixed maps, not mask.r).
const (
	paramMasqueDecal  = 0x393121b3 // macro_mask_map_texture
	paramOpaciteDecal = 0xb4d4ff02 // decal_opacity
)

var shadersMasqueDecal = map[uint32]bool{
	0x25144b6b: true, 0x47b5f7e5: true,
	0xe7c923fb: true, 0x6c9041ff: true, 0x9b2a48b0: true, 0xc631cc1b: true, 0xb0f56e14: true, 0x177ed750: true,
}

// masqueDecalDuShader returns the coverage mask bound at macro_mask_map_texture and the declared
// decal_opacity of a traced masked decal shader (shadersMasqueDecal); 0 and nil otherwise.
func masqueDecalDuShader(shader uint32, params ParametresShader, pp postprocessLu) (uint32, *float32) {
	if !shadersMasqueDecal[shader] || params == nil {
		return 0, nil
	}
	o, ok := params[paramMasqueDecal]
	if !ok {
		return 0, nil
	}
	var opacite *float32
	if c, ok := params[paramOpaciteDecal]; ok && c >= 0 && c+4 <= len(pp.constantes) {
		v := lecteurConstantes(pp.constantes).f(c)
		opacite = &v
	}
	return pp.textures[o], opacite
}

// masqueDecal is a decal coverage mask as the viewer's alpha map reads it: the bitmap's red,
// linear (decoded from sRGB when the bitmap is), in all three color channels, opaque.
func masqueDecal(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		v := src.Pix[i]
		if t.SRGB {
			v = uint8(math.Round(255 * float64(min(max(srgbVersLineaire(v), 0), 1))))
		}
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = v, v, v, 255
	}
	return dst
}

// decalPrint is the decal's sRGB base color with its coverage in alpha: per pixel, the color the
// sheet's red picks between the three colors (red 1, 0.5, 0), and the sheet's green as alpha.
func decalPrint(src *image.NRGBA, couleurs [3][3]float32) *image.NRGBA {
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		r := float64(src.Pix[i]) / 255
		hi := min(max(2*r-1, 0), 1)
		lo := min(max(1-2*r, 0), 1)
		for c := range 3 {
			v := float64(couleurs[1][c]) + (float64(couleurs[0][c])-float64(couleurs[1][c]))*hi
			v += (float64(couleurs[2][c]) - v) * lo
			dst.Pix[i+c] = uint8(math.Round(255 * srgbDeLineaire(v)))
		}
		dst.Pix[i+3] = src.Pix[i+1]
	}
	return dst
}

// decalImprime reports whether the material is a colored sheet decal: drawn blended from its
// baked print.
func (m Materiau) decalImprime() bool {
	return m.Decal != nil && m.Decal.Coloree && m.Decal.Feuille != 0
}

// decalCouches reports whether the material is a layered-family decal of the alpha-blended decal
// rank whose first layer is a color map: graffiti, posters, stickers (261 materials over the built
// maps, 66 on Streets). It is drawn blended like a sheet print, from its color map with the map's
// own alpha (imageCouleurAlpha) times the layer's tint. Until 2026-11-29 it kept the opaque
// layered drawing and the color map went out as JPEG, so its clear texels drew as black sheets.
// Its output alpha is the layer opacity times the color map's alpha, straight (not
// premultiplied), with no clip in the visible pass: Library decal-alpha-dxil.md, CONFIRMED from
// DXIL on d898a5bd, 7c525e14, 3b180e22 and 12f0febe. The game also blends the decal's
// roughness/metal into its G-buffer (12f0febe, 3b180e22); this export carries only its color.
// A stencil decal (Pochoir: c0b84a6a, the AXYS logos) is not one: its color is
// decal_tint_color x color_map (Library decal-stencil.md, CONFIRMED from DXIL), drawn by the
// view's stencil path from `extras.pochoir`. Taken here (2026-11-29, 05412e56 onward), the print
// path ignored the tint and the light-blue logos drew as their grey mask.
func (m Materiau) decalCouches() bool {
	if m.Melange != melangeDecalAlpha || m.Decal != nil || m.Pochoir != nil || m.Couches == nil || len(m.Couches.Couches) == 0 {
		return false
	}
	k := m.Couches.Couches[0]
	return k.Sorte == CoucheCouleur && k.Bitmap != 0
}

// decalBlend reports whether the viewer draws the material as a blended decal (extras.decal).
func (m Materiau) decalBlend() bool {
	return m.decalImprime() || m.decalCouches()
}

// SansDessin reports whether the material is left out of the export: a relief-only sheet decal,
// and a decal of another family that carries no color of its own (no print, no layers, no hard
// surface, no emission, no stencil color, no cut mask).
func (m Materiau) SansDessin() bool {
	if m.Decal != nil {
		return !m.Decal.Coloree
	}
	return m.Melange.estDecal() && m.Couches == nil && m.Surface == nil && m.Emissif == nil &&
		m.Pochoir == nil && m.Decoupe == nil
}

// retireSansDessin removes the triangles of the materials left out of the export (SansDessin)
// from every group the GLB writes, a Forge tint's material judged by its source.
func (m *MaillageMonde) retireSansDessin() {
	sans := func(id uint32) bool {
		source := id
		if t, ok := m.teintesForge[id]; ok {
			source = t.source
		}
		mat, connu := m.Materiaux[source]
		return connu && mat.SansDessin()
	}
	retire := func(g *GroupeMaillage) {
		for id := range g.Indices {
			if sans(id) {
				delete(g.Indices, id)
			}
		}
	}
	for _, g := range []*GroupeMaillage{&m.Structure, &m.Terrain, &m.Decor, &m.Ombre} {
		retire(g)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the instanced groups (plantes_instanciees.go).
	for _, g := range m.groupesPlantes() {
		retire(g)
	}
	for i := range m.Decorateurs {
		retire(&m.Decorateurs[i].Maillage)
	}
	if m.Poses != nil {
		for i := range m.Poses.Geometries {
			retire(&m.Poses.Geometries[i].Maillage)
		}
	}
}

// cleDecalFeuille: a decal sheet's bitmap and its three print colors.
type cleDecalFeuille struct {
	feuille  uint32
	couleurs [3][3]float32
}

// decalFeuille writes a decal sheet's baked print (decalPrint) once per (sheet, colors) and returns
// the glTF texture index that reads it; pasDeTexture when the sheet is absent or unread.
func (cg *couchesGLB) decalFeuille(doc *gltfDoc, bin *tamponGLB, feuille uint32, couleurs [3][3]float32, textures map[uint32]Texture) (int, error) {
	if cg.decals == nil {
		cg.decals = map[cleDecalFeuille]int{}
	}
	cle := cleDecalFeuille{feuille, couleurs}
	if i, ok := cg.decals[cle]; ok {
		return i, nil
	}
	t, ok := textures[feuille]
	if !ok || feuille == 0 {
		cg.decals[cle] = pasDeTexture
		return pasDeTexture, nil
	}
	i, err := cg.ecritPNG(doc, bin, decalPrint(t.Image, couleurs))
	if err != nil {
		return 0, err
	}
	cg.decals[cle] = i
	return i, nil
}
