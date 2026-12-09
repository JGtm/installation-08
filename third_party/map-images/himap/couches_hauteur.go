package himap

// Les noms sont les haches murmur3 des parametres de hauteur declares par le shader.
type nomsHauteurCouche struct{ echelle, plage, accumulation uint32 }

var nomsHauteur = [4]nomsHauteurCouche{
	{0x01891e57, 0, 0x3f7411c9},
	{0x8d0a204b, 0xf0cf6a61, 0x0bc74775},
	{0x0199de50, 0x3c31e1a8, 0xbd628ce7},
	{0xa8dd0ce4, 0x16211a83, 0},
}

// HauteurCouche porte les constantes lineaires du melange par hauteur.
type HauteurCouche struct {
	Echelle, Plage, Accumulation float32
	// (LOCAL-CHANGE (infinite-theater-3d, onyx)): the blend of the base layer's coh height
	// (HauteurNiveau), one per layer 2 to 4, each read only when the shader declares it (0 sinon).
	Decalage     float32 // layerN_height_offset
	Courbure     float32 // layerN_curvature_height_influence
	Occlusion    float32 // layerN_occlusion_height_influence
	Inversion    float32 // layerN_invertheightblend, ou layerN_invert_current_height
	Precedente   float32 // layerN_previous_height_influence
	OccludeMacro float32 // layerN_occlude_macro
}

// Noms de base de la hauteur par texture « coh » (LOCAL-CHANGE (infinite-theater-3d, onyx)) :
// DXC traces of programs f0399499 (7e1afa31) and 7ac74a0a (3ee58c8d), 2026-11-25. A texture
// parameter's name is its sampler's texture-transform name minus "_transform" (check:
// detail_nnhg_map_texture_texture hashes to 0xdb310134 = nomDetailNnhgMap), so the trace's
// transforms "macro_coh_texture_texture_transform" and "layer1_coh_texture_texture_transform"
// name the parameters below. layer1_normal_intensity porte le meme hache que
// nomsCouches[0].intensiteNormale.
const (
	nomHauteurCoh          = 0x64876930 // layer1_coh_texture_texture
	nomHauteurMacro        = 0xcdfccd37 // macro_coh_texture_texture
	nomEchelleHauteurCoh   = 0xcea252f8 // layer1_height_scale
	nomEchelleHauteurMacro = 0x2d97d210 // macro_height_scale
	nomIntensiteHauteurMac = 0x02d7f1d5 // macro_normal_intensity
)

// nomsHauteurNiveau : le reglage du melange par texture « coh », par couche N = 2 a 4 (l'indice 0,
// la couche 1, est inutile).
type nomsHauteurNiveau struct {
	decalage, courbure, occlusion uint32
	inversion, inversionCourante  uint32 // layerN_invertheightblend / layerN_invert_current_height
	precedente, occludeMacro      uint32
}

var nomsHauteurNiveaux = [4]nomsHauteurNiveau{
	{},
	{0xd6970f58, 0x71693ad6, 0xb28986c3, 0x39ea28d9, 0x415afb87, 0xadfe293a, 0x3fc08d2b},
	{0x50411b65, 0xa5adb6fb, 0x202a3099, 0x3afa6bac, 0xab56021e, 0xf30c3eea, 0xd70c1b11},
	{0xf5d4355b, 0x5fffa9cb, 0x9770184d, 0x79064229, 0x4414a65a, 0x08fa7bdb, 0x53680323},
}

// hauteurNiveauParNoms lit la source de hauteur de la couche de base par texture « coh »
// (HauteurNiveau) : la variante "macro" quand le shader declare macro_height_scale, la variante
// "coh" quand il declare layer1_height_scale ; nil sinon. La texture porte les noms releves du
// trace (nomHauteurCoh, nomHauteurMacro) : son emplacement est le registre du parametre, son id
// le bitmap que le materiau y lie.
func hauteurNiveauParNoms(params ParametresShader, pp postprocessLu, c lecteurConstantes) *HauteurNiveau {
	lecture := func(variante string, texture, echelle, intensite uint32) *HauteurNiveau {
		o, ok := params[echelle]
		if !ok {
			return nil
		}
		h := &HauteurNiveau{Variante: variante, Echelle: c.f(o)}
		if t, ok := params[texture]; ok {
			// LOCAL-CHANGE (infinite-theater-3d, onyx): the shdv "register" of a bitmap parameter
			// is a byte offset for some shaders and, for the coh texture of all eleven coh/macro
			// shaders, an ordinal into the raw texture records (infinite-library coh-binding.md,
			// "Per-shader coh registers and UV", CONFIRMED on 33+ materials): the byte offset
			// first, then the ordinal. Before this, Recharge's ceiling and hallway (bitm acf0ebf4)
			// fell back to the 1x1 default.
			if id, ok := pp.textures[t]; ok && id != 0 {
				h.Texture = id
				h.Transfo = pp.transfo(t, c)
			} else if id, ok := ordinalBitmap(pp, t); ok {
				h.Texture = id
				h.Transfo = ordinalTransfo(pp, t, c)
			}
		}
		if p, ok := octetParam(params, intensite); ok {
			h.IntensiteNormale = c.f(p)
		}
		return h
	}
	if h := lecture("macro", nomHauteurMacro, nomEchelleHauteurMacro, nomIntensiteHauteurMac); h != nil {
		return h
	}
	return lecture("coh", nomHauteurCoh, nomEchelleHauteurCoh, nomsCouches[0].intensiteNormale)
}

// drapeau (LOCAL-CHANGE (infinite-theater-3d, onyx)) reads a shader `bool` constant as 0 or 1.
// The shaders declare layerN_invertHeightBlend, layerN_invert_current_height and
// layerN_occlude_macro as `bool` (libtool shader 71c12c90, 7e1afa31, 3ee58c8d -head), which a
// material stores as the integer 1: read as a float that is 1e-45, and the blend took it for off
// (Origin's Forerunner door panel, material b005f47a: layer2_invertHeightBlend = 1). A float 1.0
// counts as set too.
func drapeau(c lecteurConstantes, o int) float32 {
	if c.u32(o) == 1 || c.f(o) >= 0.5 {
		return 1
	}
	return 0
}

func litHauteur(i int, n nomsHauteurCouche, params ParametresShader, c lecteurConstantes) *HauteurCouche {
	e, ok := octetParam(params, n.echelle)
	if !ok {
		return nil
	}
	h := &HauteurCouche{Echelle: c.f(e)}
	if i > 0 {
		p, ok := octetParam(params, n.plage)
		if !ok {
			return nil
		}
		h.Plage = c.f(p)
		m := nomsHauteurNiveaux[i]
		if o, ok := octetParam(params, m.decalage); ok {
			h.Decalage = c.f(o)
		}
		if o, ok := octetParam(params, m.courbure); ok {
			h.Courbure = c.f(o)
		}
		if o, ok := octetParam(params, m.occlusion); ok {
			h.Occlusion = c.f(o)
		}
		if o, ok := octetParam(params, m.inversion); ok {
			h.Inversion = drapeau(c, o)
		} else if o, ok := octetParam(params, m.inversionCourante); ok {
			h.Inversion = drapeau(c, o)
		}
		if o, ok := octetParam(params, m.precedente); ok {
			h.Precedente = c.f(o)
		}
		if o, ok := octetParam(params, m.occludeMacro); ok {
			h.OccludeMacro = drapeau(c, o)
		}
	}
	if a, ok := octetParam(params, n.accumulation); ok {
		h.Accumulation = c.f(a)
	}
	return h
}

// LOCAL-CHANGE (infinite-theater-3d, onyx): layer1_control_map_uv2, the base layer's second control
// map (infinite-library detail-layer-dxil.md section 6.1, DXIL of shader 24d83521, permutation
// 3ac4bad4, CONFIRMED). A second sample of layer 1's control map on the macro mask's coordinates
// (TEXCOORD0.zw) with its own transform, cross-faded with the primary sample on all four channels:
//
//	w = saturate((-1 - ctl0.g) + ctl1.b + saturate(layer1_height_offset + macroMask.r) * 3)
//	control = lerp(ctl0, ctl1, w)
//
// on the RAW texture channels (ctl0.g the primary's occlusion, ctl1.b the second's height,
// macroMask.r the mask's red). Live Fire's rock (mat 7272e115) binds bitmap d52f9d7e there. The
// shader's own default for this parameter (00002d61) is an engine placeholder: only a bitmap the
// material binds itself is read (defautsDetail does not fill this name), never the default.

// ControleUV2 : la seconde carte de controle de la couche de base et son reglage.
type ControleUV2 struct {
	Bitmap          uint32
	Transfo         Transfo
	DecalageHauteur float32 // layer1_height_offset
}

const (
	nomControleUV2       = 0x5091f1de // layer1_control_map_uv2_texture
	nomDecalageHauteurC1 = 0xb09f2d0c // layer1_height_offset
)

// controleUV2ParNoms lit la seconde carte de controle de la couche de base ; nil quand le shader
// ne la declare pas ou que le materiau n'y lie pas de bitmap a son octet (ni defaut du shader, ni
// ordinal : le parametre n'est pas une texture coh).
func controleUV2ParNoms(params ParametresShader, pp postprocessLu, c lecteurConstantes) *ControleUV2 {
	o, ok := params[nomControleUV2]
	if !ok {
		return nil
	}
	id, ok := pp.textures[o]
	if !ok || id == 0 {
		return nil
	}
	out := &ControleUV2{Bitmap: id, Transfo: pp.transfo(o, c)}
	if oo, ok := octetParam(params, nomDecalageHauteurC1); ok {
		out.DecalageHauteur = c.f(oo)
	}
	return out
}

// exportControleUV2 : la seconde carte de controle dans les extras de la couche de base (image
// deja ecrite au role imageControleHauteur : R, V, B = alpha, V, R d'origine comme la primaire, A =
// le bleu d'origine, la hauteur du poids). `indice` : la couleur de la couche (un degrade) lit son
// indice dans la carte de controle elle-meme, et le melange le change aussi.
func exportControleUV2(u *ControleUV2, tex int, indice bool) map[string]any {
	out := map[string]any{
		"texture": tex, "echelle": u.Transfo.Echelle, "decalage": u.Transfo.Decalage,
		"decalageHauteur": u.DecalageHauteur,
	}
	if indice {
		out["indice"] = true
	}
	return out
}

// MatiereCouche porte le reglage de rugosite et de metal d'un degrade.
// LOCAL-CHANGE (infinite-theater-3d, onyx): MetalBrut, a color layer whose roughness is remapped
// while its metal stays the raw control channel (litMatiereCouleur); Metal is then unused.
type MatiereCouche struct {
	Blanc, Noir, Metal float32
	MetalBrut          bool
}

var nomsMatiere = [4][3]uint32{
	{0x97746f4a, 0x1ef28305, 0xbdb60451}, // layer1_roughness_white, _black, layer1_metallic
	{0x29dfeec4, 0x6b06bdf0, 0xb95cd1c1}, {0x6bc1b270, 0x4e25e2ea, 0xe4e2bbe2}, {0xa700a865, 0xb43430cd, 0x9ea02f0b},
}

// litMatiere lit le reglage d'un degrade : rugosite = indice x (black + white) + black, comme
// dans le jeu (infinite-library 4aacabf : Blanc est la PENTE white, Noir le black ; le metal est
// layerN_metallic quand le shader le declare).
func litMatiere(n [3]uint32, params ParametresShader, c lecteurConstantes) *MatiereCouche {
	a, ok := octetParam(params, n[0])
	if !ok {
		return nil
	}
	b, ok := octetParam(params, n[1])
	if !ok {
		return nil
	}
	out := &MatiereCouche{Blanc: c.f(b) + c.f(a), Noir: c.f(b)}
	if m, ok := octetParam(params, n[2]); ok {
		out.Metal = c.f(m)
	} else {
		out.Metal = metalBlancNoir(n, params, c)
	}
	return out
}

// nomsMetalBlancNoir : layerN_metallic_white, layerN_metallic_black, for the shaders that give a
// layer a metal pair instead of layerN_metallic (423f2050, "UNSC Cargo Container Tan MP").
var nomsMetalBlancNoir = map[uint32][2]uint32{
	0x97746f4a: {0x96a79b8a, 0xff8e323f}, // layer1
	0x29dfeec4: {0xd460a43f, 0xf9855011}, // layer2
	0x6bc1b270: {0xcc4ab70e, 0xc3a8db25}, // layer3
	0xa700a865: {0xbc323032, 0xc4bb09f8}, // layer4
}

// nomsMetalRemap : layerN_metallic_remap_white, layerN_metallic_remap_black, the metal pair under
// the names other shaders declare (3e65bef5, Live Fire's hallway floor b8438144; infinite-library
// livefire-ground-squares.md, 2026-12-04). INFERRED: the same A x white + black as the
// metallic_white/black pair; taken as that pair (paireMetal).
var nomsMetalRemap = map[uint32][2]uint32{
	0x97746f4a: {0x610d26db, 0x783689e0}, // layer1
	0x29dfeec4: {0x8d2e7aef, 0xb3d52a02}, // layer2
	0x6bc1b270: {0x3ebb17f0, 0xc89cc26f}, // layer3
	0xa700a865: {0x098f2d0a, 0x5bf4cbf1}, // layer4
}

// paireMetal : the offsets of a layer's metal pair (white, black), under either name set; ok=false
// when the shader declares neither complete pair.
func paireMetal(n0 uint32, params ParametresShader) (w, b int, ok bool) {
	for _, noms := range []map[uint32][2]uint32{nomsMetalBlancNoir, nomsMetalRemap} {
		p, found := noms[n0]
		if !found {
			continue
		}
		ow, okW := octetParam(params, p[0])
		ob, okB := octetParam(params, p[1])
		if okW && okB {
			return ow, ob, true
		}
	}
	return 0, 0, false
}

// litMatiereCouleur : a color layer's roughness pair and metal. The game's roughness is the
// control red x roughness_white + roughness_black (shader 3e65bef5, CONFIRMED by
// new-decoder-manager, infinite-library livefire-ground-squares.md 2026-12-04), whichever metal
// names the shader declares, so a shader with layerN_roughness_white/black always gets the remap
// (nil, the raw control channels, without it). The metal is a constant (metallic_black) only when
// the shader's metal pair has metallic_white 0, since the viewer's layer metal is a constant and
// A x white would be lost; otherwise MetalBrut keeps the raw control channel the viewer drew before.
func litMatiereCouleur(n [3]uint32, params ParametresShader, c lecteurConstantes) *MatiereCouche {
	m := litMatiere(n, params, c)
	if m == nil {
		return nil
	}
	if ow, _, ok := paireMetal(n[0], params); ok && c.f(ow) == 0 {
		return m
	}
	m.Metal, m.MetalBrut = 0, true
	return m
}

// metalBlancNoir : the metal of a layer with a metal pair. The game's is control.a x
// metallic_white + metallic_black (423f2050 program f4a173c7 L1132-L1133, CONFIRMED). The viewer's
// layer metal is a constant, so metallic_black is taken: exact when metallic_white is 0 (Recharge's
// Platform ring 7f0a91af: white 0, black 1, a full metal that read as dielectric before). INFERRED
// gap: a nonzero metallic_white is not drawn. 0 when the shader declares no pair.
func metalBlancNoir(n [3]uint32, params ParametresShader, c lecteurConstantes) float32 {
	for _, noms := range []map[uint32][2]uint32{nomsMetalBlancNoir, nomsMetalRemap} {
		if o, ok := octetParam(params, noms[n[0]][1]); ok && noms[n[0]][1] != 0 {
			return c.f(o)
		}
	}
	return 0
}

// nomRugositeBase : layer1_base_roughness, la rugosite CONSTANTE de la couche de base des shaders
// qui ne lui donnent pas de roughness_white/black (famille 71c12c90 : listing 3b5383db
// L1073-L1251 ; son metal est layer1_metallic, L1065-L1211).
const nomRugositeBase = 0x85f1ee8c

// litMatiereBase lit la rugosite constante de la couche de base (nomRugositeBase) : Blanc = Noir =
// layer1_base_roughness, le metal layer1_metallic (0 sans lui). nil quand le shader ne la declare
// pas. Non lus (inferred : une variation locale, pas la valeur de la surface) : les motifs
// primary/secondary graphic, greeble, wear, staining et emissive lens qui la remplacent par
// endroits, et layer1_curvature_roughness_add.
func litMatiereBase(params ParametresShader, c lecteurConstantes) *MatiereCouche {
	o, ok := octetParam(params, nomRugositeBase)
	if !ok {
		return nil
	}
	r := c.f(o)
	out := &MatiereCouche{Blanc: r, Noir: r}
	if m, ok := octetParam(params, nomsMatiere[0][2]); ok {
		out.Metal = c.f(m)
	}
	return out
}
