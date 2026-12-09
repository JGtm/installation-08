// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. The level template's macro control map.
//
// The layered level shaders e0ef557f and 437649f6 end their surface with one more map, after the
// template layers are blended (pixel listings e0ef557f/693bf529 L1578-1620 and 437649f6/6b885e04,
// the same block, CONFIRMED in the DXIL):
//
//	uv  = TEXCOORD0.xy * macro_control_map_texture_transform.xy + .zw   (mesh UV0)
//	mc  = sample(macro_control_map, uv)
//	ov(b, m) = m <= 0.5 ? 2 b m : 1 - 2 (1 - b)(1 - m)
//	roughness = lerp(r, ov(r, mc.r), macro_roughness_intensity)
//	occlusion = ao * lerp(1, mc.g, macro_occlusion_intensity)
//	metal     = lerp(m, ov(m, mc.a), macro_metallic_intensity)
//
// TEXCOORD0.xy is the first UV stream the vertex program pulls (e0ef557f vertex e2dbf397 L566-581,
// scaled by its cbuffer register 2; TEXCOORD0.zw the second, the macro mask's set). Shader 7a8173f8
// declares no macro control map.
package himap

// MacroControle : la carte de controle macro d'un materiau de niveau et ses trois intensites.
type MacroControle struct {
	Bitmap                     uint32
	Transfo                    Transfo
	Rugosite, Occlusion, Metal float32
}

const (
	nomMacroControle   = 0x07255b3b // macro_control_map_texture_textureindex (shdv e0ef557f param 47, byte 36)
	nomMacroRugosite   = 0xd5cd9ecb // macro_roughness_intensity
	nomMacroOcclusion  = 0x69a2a650 // macro_occlusion_intensity
	nomMacroMetallique = 0xd52a1f91 // macro_metallic_intensity
)

// macroControleParNoms lit la carte de controle macro ; nil quand le shader ne la declare pas ou
// que le materiau n'y lie pas de bitmap. Une intensite absente vaut 1 (le defaut du shader).
func macroControleParNoms(params ParametresShader, pp postprocessLu, c lecteurConstantes) *MacroControle {
	o, ok := params[nomMacroControle]
	if !ok {
		return nil
	}
	id, ok := pp.textures[o]
	if !ok || id == 0 || id == 0xFFFFFFFF {
		return nil
	}
	out := &MacroControle{Bitmap: id, Transfo: pp.transfo(o, c), Rugosite: 1, Occlusion: 1, Metal: 1}
	for _, d := range []struct {
		nom  uint32
		dest *float32
	}{{nomMacroRugosite, &out.Rugosite}, {nomMacroOcclusion, &out.Occlusion}, {nomMacroMetallique, &out.Metal}} {
		if oo, ok := octetParam(params, d.nom); ok {
			*d.dest = c.f(oo)
		}
	}
	return out
}

// exportMacroControle : la carte dans les extras du materiau (`couches.macroControle`), image ecrite
// au role imageControle (R, V, B = alpha, V, R d'origine) ; `canaux` l'ordre des canaux d'une image
// brute (imageBrutBC), 0 sinon.
func exportMacroControle(m *MacroControle, tex, canaux int) map[string]any {
	out := map[string]any{
		"texture": tex, "echelle": m.Transfo.Echelle, "decalage": m.Transfo.Decalage,
		"rugosite": m.Rugosite, "occlusion": m.Occlusion, "metal": m.Metal,
	}
	if canaux > 0 {
		out["canaux"] = canaux
	}
	return out
}
