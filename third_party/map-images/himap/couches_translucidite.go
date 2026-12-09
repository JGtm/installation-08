// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): the foliage translucency of the clump shaders.
//
// A clump shader's G-buffer program writes shading model 2 (foliage) in Target1.a (2/255) and, in
// Target2, the translucency amount (z) and the byte `translucencyColor | 120` (w). The deferred
// lighting pass (shbc 7ef7bccd, the sun at L4153-L4470) reads them back: the sun's diffuse N.L is
// wrapped by a code-dependent amount and a transmission lobe is added, colored by the code (code
// 1 or 2: saturate(2 x albedo)). The constants that make the amount are the material's, read here
// by name; the viewer (layeredMaterial.ts, FOLIAGE_TRANSLUCENCY) evaluates the rest per pixel.
//
// Evidence (DXIL, CONFIRMED): pixel program 03dfe9db (shader bd7bb1c4) L868-L940, L1986-L2071:
//
//	thickness = control.b x thicknessRemap_white + thicknessRemap_black
//	amount    = (1 - thickness)
//	          - (1 - thickness)(1 - translucencyMultiplierFar) x saturate(viewDist / translucencyFadeDistance)
//	          - (1 - saturate(h)) x heightBasedTranslucencyFade
//
// with h the vertex's height above the instance's base over instance_height (vertex program
// 1bd827a8 L2414-L2417: the divisor is $Globals @256, instance_height, with no instance scale).
package himap

// Translucidite : les constantes de la translucidite d'un shader de touffe (nil ailleurs).
type Translucidite struct {
	// Code : translucencyColor, l'octet que le G-buffer ecrit (0 l'albedo, 1 et 2 saturate(2 x
	// albedo), 3 a 6 la table transDataColors du shader de lumiere).
	Code int
	// EpaisseurBlanc, EpaisseurNoir : thicknessRemap_white / _black (epaisseur = bleu x blanc + noir).
	EpaisseurBlanc, EpaisseurNoir float32
	// Fondu : translucencyFadeDistance ; MultiplicateurLoin : translucencyMultiplierFar.
	Fondu, MultiplicateurLoin float32
	// FonduHauteur : heightBasedTranslucencyFade ; HauteurInstance : instance_height.
	FonduHauteur, HauteurInstance float32
	// Forge (LOCAL-CHANGE (infinite-theater-3d, onyx)): a Forge foliage shader (feuillageForge),
	// whose code byte carries its backscatter: Enveloppe = ((byte >> 3) & 15) / 15, the share of the
	// deferred pass's N.L wrap. A clump writes `code | 120` (Enveloppe 1, not exported).
	Forge     bool
	Enveloppe float32
	// Teinte (LOCAL-CHANGE (infinite-theater-3d, onyx)): the bush shader's world-position tint
	// (26d9cfc7, feuillageTeinte); nil elsewhere.
	Teinte *TeinteMonde
	// Blanc, Puissance: translucency_white and TRANSLUCENCY_AO_POWER, the bush's transmission amount
	// translucency_white x w^TRANSLUCENCY_AO_POWER x (1 - nnrt.a) (Library foliage-dxil.md
	// "Transmission"; w the per-vertex weight, not exported yet: the viewer draws it only with w).
	Blanc, Puissance float32
}

// TeinteMonde (LOCAL-CHANGE (infinite-theater-3d, onyx)): 26d9cfc7's tint chain (Library
// foliage-dxil.md "The tint term", program dd4b22d5 / eefee68a): A = color x surface_color_tint;
// tm = ColorTintMap at uv = (wp.x / Echelle, 1 - wp.y / Echelle) x transform.xy + transform.zw
// (wp the world xy) x Influences, desaturated toward luminance by Desaturation; k = (1 - nnrt.a) x
// Multiplicateur (register 70 .w, pvImpostorBake, is 1); T = A + k x tm; albedo = A +
// overlay(sqrt(T), sqrt(A))^2.
type TeinteMonde struct {
	Carte          uint32
	Transfo        Transfo
	Influences     [3]float32
	Desaturation   float32
	Multiplicateur float32
	Echelle        float32
}

// The tint chain's parameter names (murmur3, libtool hash) and the map's slot alias (26d9cfc7's
// declared parameters: ColorTintMap_texture's slot byte 236 under 0x752439f4).
const (
	nomCarteTeinteEmplacement = 0x752439f4
	nomRedInfluence           = 0xab7d95e3
	nomGreenInfluence         = 0xf817173f
	nomBlueInfluence          = 0x5e85aa3c
	nomColorTintMultiplier    = 0xc00b5589
	nomWorldPositionScale     = 0x2c1de216
	nomDesaturationValue      = 0x9fea64e2
	nomTranslucencyWhite      = 0x11306991
	nomTranslucencyAOPower    = 0xc8c34902
)

// teinteMonde reads the tint chain when the shader declares its map and the material binds it.
func teinteMonde(params ParametresShader, pp postprocessLu, c lecteurConstantes) *TeinteMonde {
	o, ok := octetParam(params, nomCarteTeinteEmplacement)
	if !ok {
		return nil
	}
	id, ok := pp.textures[o]
	if !ok || id == 0 {
		return nil
	}
	t := &TeinteMonde{Carte: id, Transfo: pp.transfo(o, c)}
	for i, nom := range []uint32{nomRedInfluence, nomGreenInfluence, nomBlueInfluence} {
		if oo, ok := octetParam(params, nom); ok {
			t.Influences[i] = c.f(oo)
		}
	}
	for _, d := range []struct {
		nom  uint32
		dest *float32
	}{{nomDesaturationValue, &t.Desaturation}, {nomColorTintMultiplier, &t.Multiplicateur}, {nomWorldPositionScale, &t.Echelle}} {
		if oo, ok := octetParam(params, d.nom); ok {
			*d.dest = c.f(oo)
		}
	}
	if t.Echelle == 0 {
		return nil
	}
	return t
}

// feuillageForge (LOCAL-CHANGE (infinite-theater-3d, onyx)): the Forge foliage shaders whose
// G-buffer program writes shading model 2 (Target1.w = 2/255), DXIL CONFIRMED:
//
//   - c248dbc8 (Solitude's hanging roots, mat 7ee742a2), program 66997055: Target2.z = 0 and
//     Target2.w = 120/255, both constants: code 0, full wrap, no transmission whatever the material.
//   - 26d9cfc7 (Leafy Bush C, mat 6b25ba99), program eefee68a: Target2.w = (bTranslucencyPreintegrated
//     ? 128 : 0) | translucencyColor | (saturate(translucencyBackscatter) x 15.99) << 3 (%431);
//     Target2.z = fade x (1 - vertAO), vertAO = (1 + (nnrt.a - 1) x w^TRANSLUCENCY_AO_POWER) x
//     translucency_white + translucency_black, w a per-vertex weight (pixel input TEXCOORD5.w, the
//     vertex program 54ba29e6's per-mesh stream 4), fade 1 when max_distance_fadeout is 0.
//
// The per-vertex weight is not exported yet, so both draw with amount 0 (thickness 1: the clump
// rule's base 1 - (blue x 0 + 1) = 0); the bush's transmission (at most translucency_white, 0.23 on
// 6b25ba99) is missing until it is (docs/TODO.md).
var feuillageForge = map[uint32]bool{
	0xc248dbc8: true,  // constant code byte
	0x26d9cfc7: false, // code byte from the material
}

const (
	nomTranslucencyBackscatter = 0x3b7f9c47 // translucencyBackscatter
	// The backscatter's 4 bits: saturate(b) x 15.99 truncated (eefee68a %423-%426), read back / 15.
	diffusionArriereQuantification = 15.99
	enveloppeDiffusionArriereMax   = 15
)

// translucideForge reads a Forge foliage shader's code and wrap share, and the bush's tint chain and
// transmission constants; nil for other shaders.
func translucideForge(shader uint32, params ParametresShader, pp postprocessLu, c lecteurConstantes) *Translucidite {
	fixe, ok := feuillageForge[shader]
	if !ok {
		return nil
	}
	t := &Translucidite{Forge: true, Enveloppe: 1, EpaisseurNoir: 1}
	if fixe {
		return t
	}
	if o, ok := octetParam(params, nomTranslucencyColor); ok {
		t.Code = int(int32(c.u32(o))) & 7
	}
	if o, ok := octetParam(params, nomTranslucencyBackscatter); ok {
		b := min(max(c.f(o), 0), 1)
		t.Enveloppe = float32(int(b*diffusionArriereQuantification)) / enveloppeDiffusionArriereMax
	}
	if o, ok := octetParam(params, nomTranslucencyWhite); ok {
		t.Blanc = c.f(o)
	}
	if o, ok := octetParam(params, nomTranslucencyAOPower); ok {
		t.Puissance = c.f(o)
	}
	t.Teinte = teinteMonde(params, pp, c)
	return t
}

// normaleAlpha: a Forge foliage material whose shader reads its normal map's alpha (nnrt.a: the
// bush's tint weight and transmission amount), so the layer's normal is exported with it.
func (t *Translucidite) normaleAlpha() bool {
	return t != nil && t.Forge && (t.Teinte != nil || t.Blanc != 0)
}

// Noms hashes (murmur3 du texte, libtool hash) des constantes lues.
const (
	nomTranslucencyColor           = 0xb8894fe6 // translucencyColor
	nomThicknessRemapWhite         = 0xe331781b // thicknessRemap_white
	nomThicknessRemapBlack         = 0xf473ec39 // thicknessRemap_black
	nomTranslucencyFadeDistance    = 0x9696bf0a // translucencyFadeDistance
	nomTranslucencyMultiplierFar   = 0xed741c54 // translucencyMultiplierFar
	nomHeightBasedTranslucencyFade = 0x6b96059c // heightBasedTranslucencyFade
	nomInstanceHeight              = 0x0d567367 // instance_height
)

// shadersTranslucides : the clump shaders whose G-buffer program writes the foliage model and the
// translucency byte. A sweep of every pixel program of the 23 clump shaders (Library
// livefire-green-building.md section 2.2's list; DXC listings of the Library's shader sweep, each
// program's Target2.w = `or i32 translucencyColor, 120` / 255 and Target1.w = 2/255 on the
// production branch): these 14 do. The 9 others (a8a4da32, 37eae70f, 0ebc31a9, cedf66bd,
// 96138734, f1daf570, b191ba21, d5a83a7c, e2c3620a) declare translucencyColor but write model 1
// and Target2.w = 0 (program 5e00d394): no translucency.
var shadersTranslucides = map[uint32]bool{
	0xd313108e: true, 0xbd7bb1c4: true, 0x89b8bf6e: true, 0x12307544: true, 0x9a375a24: true,
	0x6a40beb9: true, 0x66432a5c: true, 0xe1aba2af: true, 0x527726f4: true, 0x7f613f65: true,
	0xdb79287f: true, 0x5e029df3: true, 0x65abfc99: true, 0xf4295fbc: true,
}

// translucideParNoms lit la translucidite d'un materiau dont le shader l'ecrit ; nil sinon, ou
// quand le shader ne declare pas translucencyColor.
func translucideParNoms(shader uint32, params ParametresShader, c lecteurConstantes) *Translucidite {
	if !shadersTranslucides[shader] {
		return nil
	}
	o, ok := octetParam(params, nomTranslucencyColor)
	if !ok {
		return nil
	}
	t := &Translucidite{Code: int(int32(c.u32(o)))}
	for _, d := range []struct {
		nom  uint32
		dest *float32
	}{
		{nomThicknessRemapWhite, &t.EpaisseurBlanc}, {nomThicknessRemapBlack, &t.EpaisseurNoir},
		{nomTranslucencyFadeDistance, &t.Fondu}, {nomTranslucencyMultiplierFar, &t.MultiplicateurLoin},
		{nomHeightBasedTranslucencyFade, &t.FonduHauteur}, {nomInstanceHeight, &t.HauteurInstance},
	} {
		if oo, ok := octetParam(params, d.nom); ok {
			*d.dest = c.f(oo)
		}
	}
	return t
}

// exportTranslucidite : la description GLB (`couches.translucidite`).
func exportTranslucidite(t *Translucidite) map[string]any {
	out := map[string]any{
		"code":               t.Code,
		"epaisseur":          [2]float32{t.EpaisseurBlanc, t.EpaisseurNoir},
		"fondu":              t.Fondu,
		"multiplicateurLoin": t.MultiplicateurLoin,
		"fonduHauteur":       t.FonduHauteur,
		"hauteurInstance":    t.HauteurInstance,
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a Forge foliage shader's wrap share.
	if t.Forge {
		out["enveloppe"] = t.Enveloppe
		if t.Blanc != 0 {
			out["transmission"] = [2]float32{t.Blanc, t.Puissance}
		}
	}
	return out
}

// exportTeinteMonde: the tint chain's GLB description (`couches.translucidite.teinte`), its map as
// a glTF texture index.
func exportTeinteMonde(t *TeinteMonde, carte int) map[string]any {
	return map[string]any{
		"carte":          carte,
		"echelle":        t.Transfo.Echelle,
		"decalage":       t.Transfo.Decalage,
		"influences":     t.Influences,
		"desaturation":   t.Desaturation,
		"multiplicateur": t.Multiplicateur,
		"echelleMonde":   t.Echelle,
	}
}
