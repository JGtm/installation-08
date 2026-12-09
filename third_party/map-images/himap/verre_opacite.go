// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-12-05.
//
// Package himap — verre_opacite.go: the opacity and color of the game's glass shader 71ea41c5
// (Aquarius's ocean windows, Recharge's hall windows), read per material.
//
// Source, CONFIRMED from DXIL: forward pixel program 49b7ba22 of shader 71ea41c5 (libtool
// `shader 71ea41c5`, listing 71ea41c5_49b7ba22_pixel.txt). $Globals row 0 is base_opacity,
// base_far_opacity, base_depth_fade_start, base_depth_fade_end; row 1 is base_opacity_exponent and
// base_color. The alpha written to SV_Target0.w (%1759 = max(0, min(%252, 65504))) is:
//
//	d     = distance from the camera to the pixel                        (%120, sqrt of the view vector)
//	t     = saturate((d - fade_start) / (fade_end - fade_start))          (%219-%223)
//	near  = lerp(base_opacity, base_far_opacity, t*t*(3-2t))              (%239-%248)
//	fres  = saturate((1 - saturate(dot(toCamera, N))) ^ opacity_exponent) (%226-%238)
//	alpha = saturate(near + (1 - near) * fres)                             (%249-%252)
//
// base_color is the lit albedo: F0 = lerp(0.04, base_color, metallic) (%279-%291). The material's
// blend mode is 3 (alpha blend, melangeAlpha). Aquarius's courtyard window dcaf1700: opacity 0.7,
// far 0.9 over 0..2 u, exponent 1, color (0.159, 0.178, 0.178).
//
// The surface (Library docs/research/level-glass.md, program bc1d49b6): roughness and metal from
// the control map and the streaks map with their white/black values, and custom_FPower
// (VerreSurface). Not read here (OPEN): the base and condensation normals and the reflection cube.
package himap

import "maps"

// shadersVerreOpacite: the glass shaders whose alpha is the formula above (DXIL-traced).
var shadersVerreOpacite = map[uint32]bool{
	0x71ea41c5: true,
}

// The glass's parameters (murmur3 of the name, libtool `hash`).
const (
	nomVerreOpacite     = 0x0084e8a3 // base_opacity
	nomVerreOpaciteLoin = 0xabdefc45 // base_far_opacity
	nomVerreFonduDebut  = 0x637673b0 // base_depth_fade_start
	nomVerreFonduFin    = 0xd8cee0d5 // base_depth_fade_end
	nomVerreExposant    = 0x2e7ce4c1 // base_opacity_exponent
	nomVerreCouleurBase = 0x9e88b34b // base_color

	// Surface parameters (Library level-glass.md section 1, program bc1d49b6, CONFIRMED there).
	nomVerreRugBlanc   = 0x139fb671 // base_roughness_white
	nomVerreRugNoir    = 0xd693bd34 // base_roughness_black
	nomVerreMetalBlanc = 0x980e3c30 // base_metallic_white
	nomVerreMetalNoir  = 0xd36e77f5 // base_metallic_black
	nomVerreFPuissance = 0xff365698 // custom_FPower (mapvar.LabelHash, exact case)
	// The same name lowercased (libtool `hash` prints this one); which spelling the shader tag
	// hashes is UNREAD, so both are tried.
	nomVerreFPuissanceMin = 0xf9213ec0
	nomVerreStries     = 0x99034a70 // base_streaks_opacity
	nomVerreControle   = 0xf8e5e82a // base_control_map_texture
	nomVerreCarteStrie = 0x459fa4dd // base_streaks_control_map_texture
)

// VerreOpacite is a glass material's opacity recipe, color and surface, as its material sets them.
type VerreOpacite struct {
	Proche     float32    `json:"proche"`     // base_opacity
	Loin       float32    `json:"loin"`       // base_far_opacity
	FonduDebut float32    `json:"fonduDebut"` // base_depth_fade_start (world units from the camera)
	FonduFin   float32    `json:"fonduFin"`   // base_depth_fade_end
	Exposant   float32    `json:"exposant"`   // base_opacity_exponent
	Couleur    [3]float32 `json:"couleur"`    // base_color, linear
	// Surface (level-glass.md section 2): r = ctrlR * RugBlanc + RugNoir with
	// ctrlR = lerp(control.r, min(control.r, streaks.r), Stries), m = control.g * MetalBlanc + MetalNoir,
	// Fresnel exponent FPuissance. Absent from a material that does not declare them (Surface nil).
	Surface *VerreSurface `json:"surface,omitempty"`
}

// VerreSurface: the glass's roughness, metal and Fresnel parameters and its two control maps.
type VerreSurface struct {
	RugBlanc   float32 `json:"rugBlanc"`
	RugNoir    float32 `json:"rugNoir"`
	MetalBlanc float32 `json:"metalBlanc"`
	MetalNoir  float32 `json:"metalNoir"`
	FPuissance float32 `json:"fPuissance"`
	Stries     float32 `json:"stries"`
	// The bound bitmaps (0: none bound) and their transforms; the GLB writes them as glTF texture
	// indices (glb.go verreExtras).
	Controle      uint32  `json:"-"`
	TransfoCtrl   Transfo `json:"-"`
	CarteStries   uint32  `json:"-"`
	TransfoStries Transfo `json:"-"`
}

// bitmaps: the glass's bound control maps, without zero (textures_monde.go).
func (v *VerreOpacite) bitmaps() []uint32 {
	if v == nil || v.Surface == nil {
		return nil
	}
	var out []uint32
	for _, id := range []uint32{v.Surface.Controle, v.Surface.CarteStries} {
		if id != 0 {
			out = append(out, id)
		}
	}
	return out
}

// verreSurfaceParNoms reads the glass surface parameters; nil when one scalar is missing.
func verreSurfaceParNoms(params ParametresShader, pp postprocessLu, c lecteurConstantes) *VerreSurface {
	if _, ok := params[nomVerreFPuissance]; !ok {
		if o, ok := params[nomVerreFPuissanceMin]; ok {
			params = maps.Clone(params)
			params[nomVerreFPuissance] = o
		}
	}
	var s VerreSurface
	for _, champ := range []struct {
		nom uint32
		dst *float32
	}{
		{nomVerreRugBlanc, &s.RugBlanc}, {nomVerreRugNoir, &s.RugNoir}, {nomVerreMetalBlanc, &s.MetalBlanc},
		{nomVerreMetalNoir, &s.MetalNoir}, {nomVerreFPuissance, &s.FPuissance}, {nomVerreStries, &s.Stries},
	} {
		o, ok := params[champ.nom]
		if !ok || o < 0 || o+4 > len(pp.constantes) {
			return nil
		}
		*champ.dst = c.f(o)
	}
	if o, ok := params[nomVerreControle]; ok {
		s.Controle, s.TransfoCtrl = pp.textures[o], pp.transfo(o, c)
	}
	if o, ok := params[nomVerreCarteStrie]; ok {
		s.CarteStries, s.TransfoStries = pp.textures[o], pp.transfo(o, c)
	}
	return &s
}

// verreOpaciteParNoms reads a material's VerreOpacite from its postprocess `pp`: nil for a shader
// outside shadersVerreOpacite, or one whose parameters the material does not carry.
func verreOpaciteParNoms(shader uint32, params ParametresShader, pp postprocessLu) *VerreOpacite {
	if !shadersVerreOpacite[shader] {
		return nil
	}
	c := lecteurConstantes(pp.constantes)
	lit := func(n uint32, taille int) (int, bool) {
		o, ok := params[n]
		return o, ok && o >= 0 && o+taille <= len(pp.constantes)
	}
	var v VerreOpacite
	for _, champ := range []struct {
		nom uint32
		dst *float32
	}{
		{nomVerreOpacite, &v.Proche}, {nomVerreOpaciteLoin, &v.Loin}, {nomVerreFonduDebut, &v.FonduDebut},
		{nomVerreFonduFin, &v.FonduFin}, {nomVerreExposant, &v.Exposant},
	} {
		o, ok := lit(champ.nom, 4)
		if !ok {
			return nil
		}
		*champ.dst = c.f(o)
	}
	o, ok := lit(nomVerreCouleurBase, 12)
	if !ok {
		return nil
	}
	v.Couleur = [3]float32{c.f(o), c.f(o + 4), c.f(o + 8)}
	v.Surface = verreSurfaceParNoms(params, pp, c)
	return &v
}
