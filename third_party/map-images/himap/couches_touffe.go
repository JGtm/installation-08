// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): the control map of the clump shaders (terrain
// decorators: grass, bushes), read channel by channel as the game's programs read it.
//
// Evidence (DXIL, CONFIRMED). The gradient form, pixel program 03dfe9db (shader bd7bb1c4, Live
// Fire's grass), control sample %156 (L768), R %157, G %158, B %159, A %160:
//
//	A  the gradient index, from the TOP color at 0 to the bottom at 1 (L773-L812; infinite-library
//	   livefire-green-building.md section 2.2), and metallic = A x metallic_white + metallic_black
//	   (L878-L879)
//	G  cavity = saturate(G x cavity_white + cavity_black) (L868-L870). It goes to the G-buffer's
//	   packed AO byte (%497 L1135, %1112-%1119), which the indirect pass decodes and takes the
//	   minimum of with its other occlusions (e3685f08 L6387-L6435). It never enters the albedo.
//	B  thickness = B x thicknessRemap_white + thicknessRemap_black (L881-L882, the translucency,
//	   couches_translucidite.go)
//	R  roughness = lerp(R x near_white + near_black, R x far_white + far_black, t) with
//	   t = saturate((viewDist - wsb_blendDistNearRoughness) / (wsb_blendDistFarRoughness -
//	   wsb_blendDistNearRoughness)) (L1044-L1053, viewDist = TEXCOORD2.w, the vertex program
//	   1bd827a8's |world - camera|), then lerped from the instance's own roughness byte
//	   (TEXCOORD0.w) by pow(saturate(1 - near/farRough + h ...), near/farPow) (%397, L1015-L1027;
//	   with wsb_instanceHeightBlendNearRough = FarRough = 0, as on Live Fire, the weight is 1 at
//	   every height h >= 0 and the instance byte drops out).
//
// The same four uses in the other clump programs that declare the remaps: dd14dd67, 5e00d394 and
// the 18 programs of the Library's sweep share the $Globals layout (control index @112 or @96,
// metallic, cavity, heightBasedCavity, thickness, then the wsb remaps or roughnessRemap_white/
// _black). A clump form with its own color map (program 0675b7e2, the `surface_*` form): R x
// roughnessRemap_white + _black (L325, $Globals @228/@232), G cavity (L327, @120/@124), B
// thickness (L338, @136/@140); its alpha is never read and neither are metallic_white / _black.
package himap

import "image"

const (
	// nomControleTouffe : the clump shaders' control map (its name hash, not resolved; the DXIL
	// calls it control_map_texture).
	nomControleTouffe         = 0x255bb2ea
	nomRugositeBlanc          = 0x163597cb // roughnessRemap_white
	nomRugositeNoir           = 0x6e74f92e // roughnessRemap_black
	nomRugositeProcheBlanc    = 0xa1fe00b3 // wsb_roughnessRemapNear_white
	nomRugositeProcheNoir     = 0x177c4881 // wsb_roughnessRemapNear_black
	nomRugositeLoinBlanc      = 0xca87cdb5 // wsb_roughnessRemapFar_white
	nomRugositeLoinNoir       = 0x83c87244 // wsb_roughnessRemapFar_black
	nomDistanceRugositeProche = 0x712d05c4 // wsb_blendDistNearRoughness
	nomDistanceRugositeLoin   = 0xa8930eb7 // wsb_blendDistFarRoughness
	nomMetalTouffeNoir        = 0xce888ec4 // metallic_black
)

// RugositeDistance : a clump's far roughness and the distances it blends over (the wsb remaps):
// roughness = lerp(near, far, saturate((viewDist - Proche) / (Loin - Proche))), the near one
// being the layer's Matiere. LoinBlanc / LoinNoir are in Matiere's convention (Blanc = white +
// black, Noir = black: the viewer's mix(Noir, Blanc, R) is R x white + black).
type RugositeDistance struct {
	LoinBlanc, LoinNoir float32
	Proche, Loin        float32
}

// litTouffe marks a layer read from the clump control form (Couche.ControleTouffe) and reads its
// roughness remap and metal into Matiere, and returns the far roughness when the shader declares
// the wsb remaps (nil otherwise, or for a layer that is not a clump's). The form is the gradient
// entry on nomControleTouffe (every one of the 23 shaders declaring it splits the control's alpha,
// section 2.2) and a color form on the same control whose shader declares the clump's thickness
// remap (thicknessRemap_white): the non-clump surface shaders that share that control slot are
// left as they were.
//
// The metal: the gradient form's is A x metallic_white + metallic_black; only metallic_black is
// kept (the viewer's gradient layer has a constant metal), so a metallic_white other than 0 is not
// drawn (0 on Live Fire's 675a9576). The color form reads no metallic: 0.
func litTouffe(k *Couche, n nomsCouche, params ParametresShader, c lecteurConstantes) *RugositeDistance {
	if n.controle != nomControleTouffe || k.Controle == 0 {
		return nil
	}
	if k.Sorte != CoucheDegrade && !declare(params, nomThicknessRemapWhite) {
		return nil
	}
	k.ControleTouffe = true
	k.IndiceRouge = false
	f := func(nom uint32) (float32, bool) {
		o, ok := octetParam(params, nom)
		if !ok {
			return 0, false
		}
		return c.f(o), true
	}
	m := &MatiereCouche{Blanc: 1, Noir: 0} // no remap declared: the raw red
	pb, okPB := f(nomRugositeProcheBlanc)
	pn, okPN := f(nomRugositeProcheNoir)
	rb, okRB := f(nomRugositeBlanc)
	rn, okRN := f(nomRugositeNoir)
	switch {
	case okPB && okPN:
		m.Blanc, m.Noir = pb+pn, pn
	case okRB && okRN:
		m.Blanc, m.Noir = rb+rn, rn
	}
	if k.Sorte == CoucheDegrade {
		if mn, ok := f(nomMetalTouffeNoir); ok {
			m.Metal = mn
		}
	}
	k.Matiere = m
	lb, okLB := f(nomRugositeLoinBlanc)
	ln, okLN := f(nomRugositeLoinNoir)
	dp, okDP := f(nomDistanceRugositeProche)
	dl, okDL := f(nomDistanceRugositeLoin)
	if !okPB || !okPN || !okLB || !okLN || !okDP || !okDL {
		return nil
	}
	return &RugositeDistance{LoinBlanc: lb + ln, LoinNoir: ln, Proche: dp, Loin: dl}
}

// exportRugositeDistance : la description GLB (`couches.rugositeDistance`): far Blanc, far Noir,
// near distance, far distance.
func exportRugositeDistance(r *RugositeDistance) [4]float32 {
	return [4]float32{r.LoinBlanc, r.LoinNoir, r.Proche, r.Loin}
}

// canauxControleTouffe : a clump's control map in the readers' order (the role
// imageControleTouffe): R = 255 - the alpha (the readers' gradient runs bottom 0 to top 1, the
// game's alpha top 0 to bottom 1), V = 255 (the cavity is not an albedo factor), B = the red (the
// roughness), A = the blue (the thickness). A one-channel format reads (v, 0, 0, 1) in the game:
// the bottom color, roughness v, thickness 0.
func canauxControleTouffe(t Texture) *image.NRGBA {
	src := t.Image
	dst := image.NewNRGBA(src.Rect)
	for i := 0; i+3 < len(src.Pix); i += 4 {
		p := src.Pix[i : i+4 : i+4]
		if t.Monocanal {
			copy(dst.Pix[i:i+4], []uint8{0, 255, p[0], 0})
			continue
		}
		copy(dst.Pix[i:i+4], []uint8{255 - p[3], 255, p[0], p[2]})
	}
	return dst
}
