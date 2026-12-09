// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-30.

// Package himap — glb_ciel_objet.go: the scenario's sky object (ciel_objet.go) in the GLB.
//
// FORMAT. Scene extras `levelupSkyDome`, absent when the map has no readable sky object:
//
//	object    the sky object's GlobalID (8 hex digits)
//	frame     "local": the dome's own frame, centered on its origin, in glTF axes (x, z, -y of
//	          Halo's, as every node of the GLB) and the mode's units; it is not placed
//	position  accessor, VEC3 float, one per vertex
//	uv        accessor, VEC2 float, uv set 0 per vertex, raw (the transform is per map, below)
//	parts     one per material, in the mode's material order:
//	          material, shader (hex), blend (the material's blend byte: 0 opaque, 3 alpha blend;
//	          -1 unread), indices (accessor, SCALAR uint32, three per triangle into position),
//	          colorMap / emissiveMap (a key of `textures`; absent when the term is zero or
//	          unread), constants (absent for a shader whose layout is not decoded), named after
//	          the shader's $Globals: colorMapTint, colorMapTransform [sx, sy, ox, oy],
//	          colorMapIntensity, primarySunColor, skyColorPosZ, skyIntensity, staticTint,
//	          staticTintIntensity, distortion [ox, oy, strength], and for the forward shader
//	          emissiveColor, emissiveMapTransform, emissiveIntensity, transparency,
//	          depthFadeRange, vertexAlphaMultiplicative; for a shader with a uv offset map
//	          (447c2d42, f5009b1f) uvOffsetMap (a key of `textures`, when its intensity is not
//	          zero), uvOffsetMapTransform, uvOffsetSpeed [x, y], uvOffsetIntensity; for the unlit
//	          shader (25774c59, its albedo in colorMap*, its self-illumination in emissive*)
//	          scrollRate [u, v], lightingIntensityMultiplier. A map's coordinate is uv x [sx, sy] +
//	          [ox, oy].
//	textures  by bitmap GlobalID (8 hex digits):
//	          HDR (the game's BC6H): {"bufferView", "width", "height", "levels", "format":
//	          "rgb9e5", "max"}. The view holds `levels` mip levels, level 0 first, each
//	          max(width>>k, 1) x max(height>>k, 1) texels, row-major from the bitmap's first row
//	          (v = 0), one little-endian uint32 per texel in GL_RGB9_E5 / UNSIGNED_INT_5_9_9_9_REV
//	          layout (rgb9e5). Linear values in the game's units; `max` is level 0's largest.
//	          Any other: {"texture" (a glTF texture index, PNG before the KTX2 pass), "width",
//	          "height", "srgb"}.
//
// WHY RGB9E5. The panorama is BC6H (linear float, 4096 x 2048 on Live Fire) and the KTX2 pass
// (internal/texcompress) only encodes 8-bit color. RGB9E5 keeps the HDR range (to 65408) at 4
// bytes a texel, half of RGBA16F, so the panorama ships at the game's own size with its mips in
// about 43 MiB instead of 85 (2048 x 1024, 11 MiB, in a standard build); WebGL2 samples it with linear filtering (three.js UnsignedInt5999Type with
// RGBFormat), and it cannot be color-rendered, so its mips are built here rather than by the
// viewer. Its shared exponent costs the weakest channel precision against the strongest (9 bits
// for the strongest): the sky's blue leads, red keeps about 7 bits, below what the 8-bit display
// shows after the exposure.
package himap

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image/png"
	"math"
	"slices"
)

// CleCielObjetGLB: the scene extras key of the sky object.
const CleCielObjetGLB = "levelupSkyDome"

// hexID: a GlobalID as 8 lowercase hex digits.
func hexID(id uint32) string { return fmt.Sprintf("%08x", id) }

// extrasCielObjet writes the dome's geometry and textures into the buffer and returns its scene
// extras entry; nil without a sky object. An image that fails to encode leaves its texture out.
func extrasCielObjet(doc *gltfDoc, bin *tamponGLB, c *CielObjet) map[string]any {
	if c == nil || len(c.Parts) == 0 || len(c.Sommets) < 3 {
		return nil
	}
	n := len(c.Sommets) / 3
	pos := make([]float32, 0, 3*n)
	lo := []float32{float32(math.Inf(1)), float32(math.Inf(1)), float32(math.Inf(1))}
	hi := []float32{float32(math.Inf(-1)), float32(math.Inf(-1)), float32(math.Inf(-1))}
	for i := 0; i+2 < len(c.Sommets); i += 3 {
		v := [3]float32{c.Sommets[i], c.Sommets[i+2], -c.Sommets[i+1]}
		for k := range v {
			lo[k], hi[k] = min(lo[k], v[k]), max(hi[k], v[k])
		}
		pos = append(pos, v[:]...)
	}
	accPos := ajouteAccesseurCiel(doc, bin, pos, glComponentF32, n, "VEC3", glArrayBuffer)
	doc.Accessors[accPos].Min, doc.Accessors[accPos].Max = lo, hi
	uv := c.UV
	if len(uv) != 2*n {
		uv = make([]float32, 2*n)
	}
	accUV := ajouteAccesseurCiel(doc, bin, uv, glComponentF32, n, "VEC2", glArrayBuffer)

	textures := map[string]any{}
	ids := make([]uint32, 0, len(c.Textures))
	for id := range c.Textures {
		ids = append(ids, id)
	}
	slices.Sort(ids) // stable file order
	for _, id := range ids {
		if e := ajouteTextureCiel(doc, bin, c.Textures[id]); e != nil {
			textures[hexID(id)] = e
		}
	}

	parts := make([]map[string]any, 0, len(c.Parts))
	for _, p := range c.Parts {
		e := map[string]any{
			"material": hexID(p.Materiau),
			"shader":   hexID(p.Shader),
			"blend":    p.Melange,
			"indices":  ajouteAccesseurCiel(doc, bin, p.Indices, glComponentU32, len(p.Indices), "SCALAR", glIndexBuffer),
		}
		if _, ok := textures[hexID(p.CarteCouleur)]; ok && p.CarteCouleur != 0 {
			e["colorMap"] = hexID(p.CarteCouleur)
		}
		if _, ok := textures[hexID(p.CarteEmissive)]; ok && p.CarteEmissive != 0 {
			e["emissiveMap"] = hexID(p.CarteEmissive)
		}
		if _, ok := textures[hexID(p.CarteDecalage)]; ok && p.CarteDecalage != 0 {
			e["uvOffsetMap"] = hexID(p.CarteDecalage)
		}
		if p.Constantes != nil {
			e["constants"] = extrasConstantesCiel(*p.Constantes)
		}
		parts = append(parts, e)
	}
	out := map[string]any{
		"object":   hexID(c.Objet),
		"frame":    "local",
		"position": accPos,
		"uv":       accUV,
		"parts":    parts,
	}
	if len(textures) > 0 {
		out["textures"] = textures
	}
	return out
}

// ajouteAccesseurCiel writes data (a slice of float32 or uint32) as one view and its accessor and
// returns the accessor's index.
func ajouteAccesseurCiel(doc *gltfDoc, bin *tamponGLB, data any, composante, count int, typ string, cible int) int {
	bin.aligne4()
	off := bin.Len()
	_ = binary.Write(bin, binary.LittleEndian, data)
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: off, ByteLength: bin.Len() - off, Target: cible})
	doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1, ComponentType: composante, Count: count, Type: typ})
	return len(doc.Accessors) - 1
}

// ajouteTextureCiel writes one dome texture (this file's FORMAT) and returns its entry; nil when it
// holds nothing or its image fails to encode.
func ajouteTextureCiel(doc *gltfDoc, bin *tamponGLB, t *TextureCiel) map[string]any {
	if t == nil {
		return nil
	}
	if t.HDR {
		if len(t.RGB9E5) == 0 {
			return nil
		}
		bin.aligne4()
		off := bin.Len()
		bin.ajoute(t.RGB9E5)
		doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: off, ByteLength: len(t.RGB9E5)})
		return map[string]any{
			"bufferView": len(doc.BufferViews) - 1, "width": t.Largeur, "height": t.Hauteur,
			"levels": t.Niveaux, "format": "rgb9e5", "max": t.Max,
		}
	}
	if t.Image == nil {
		return nil
	}
	var b bytes.Buffer
	if err := png.Encode(&b, t.Image); err != nil {
		return nil
	}
	return map[string]any{
		"texture": ajouteImage(doc, bin, b.Bytes(), mimePNG),
		"width":   t.Largeur, "height": t.Hauteur, "srgb": t.SRGB,
	}
}

// extrasConstantesCiel names a dome material's constants after the shader's $Globals.
func extrasConstantesCiel(k ConstantesCiel) map[string]any {
	tr := func(t Transfo) [4]float32 {
		return [4]float32{t.Echelle[0], t.Echelle[1], t.Decalage[0], t.Decalage[1]}
	}
	out := map[string]any{
		"colorMapTint":        k.TeinteCouleur,
		"colorMapTransform":   tr(k.TransfoCouleur),
		"colorMapIntensity":   k.IntensiteCouleur,
		"primarySunColor":     k.CouleurSoleil,
		"skyColorPosZ":        k.CouleurCielZ,
		"skyIntensity":        k.IntensiteCiel,
		"staticTint":          k.TeinteStatique,
		"staticTintIntensity": k.IntensiteTeinteStatique,
		"distortion":          k.Distorsion,
	}
	if k.Emissif {
		out["emissiveColor"] = k.CouleurEmissive
		out["emissiveMapTransform"] = tr(k.TransfoEmissive)
		out["emissiveIntensity"] = k.IntensiteEmissive
		out["transparency"] = k.Transparence
		out["depthFadeRange"] = k.FonduProfondeur
		out["vertexAlphaMultiplicative"] = k.AlphaSommet
	}
	if k.Decale {
		out["uvOffsetMapTransform"] = tr(k.TransfoDecalage)
		out["uvOffsetSpeed"] = k.VitesseDecalage
		out["uvOffsetIntensity"] = k.IntensiteDecalage
	}
	if k.Surface {
		out["scrollRate"] = k.Defilement
		out["lightingIntensityMultiplier"] = k.MultiplicateurLumiere
	}
	return out
}
