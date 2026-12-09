package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the wetness layer of the level shaders (wet streets).
//
// infinite-library docs/research/wetness-dxil.md (DXIL of ad1c73c1, Streets' dominant wet shader,
// program 5b53188f, CONFIRMED): one more layer on top of the coh/macro height-blend stack, in the
// same $Globals block, driven per pixel by a mask texture's red channel and chained to the layer
// beneath by wetness_previous_height_influence. Where wet, the roughness falls to 0.1, and to 0.02
// in a puddle, whose ripple normal map blends in by the puddle factor; the albedo takes
// wetness_color_tint, and the sediment overlay sits behind wetness_sediment_opacity. No level-wide
// or weather input: only the material's constants, its two textures, and the engine clock that pans
// the ripples. The names are murmur3 of the parameter names (mapvar.LabelHash); a texture
// parameter's name is its transform's name minus "_transform" (couches_hauteur.go), so the mask is
// "wetness_map_texture" (the trace's transform is wetness_map_texture_transform). The "_texture"
// spellings are accepted too, the coh texture's naming pattern.

// Mouillure : la couche d'eau d'un materiau (wetness_*), lue quand le shader declare
// wetness_height_offset et qu'un masque y est lie.
type Mouillure struct {
	Masque        uint32 // wetness_map_texture (rouge : la hauteur d'eau)
	TransfoMasque Transfo
	Normale       uint32 // wetness_puddle_normal_map_texture (0 : sans ride)
	TransfoNormal Transfo

	Decalage   float32    // wetness_height_offset
	Precedente float32    // wetness_previous_height_influence
	Contraste  float32    // wetness_height_blend_contrast
	Teinte     [3]float32 // wetness_color_tint

	DecalageFlaque  float32    // wetness_puddle_offset
	ContrasteFlaque float32    // wetness_puddle_height_blend_contrast
	EchelleNormale  float32    // wetness_puddle_normal_map_uv_scale
	Defilement      [2]float32 // wetness_puddle_panning_speed (u par seconde)
	IntensiteNormal float32    // wetness_puddle_normal_intensity

	// The water's own height (3e65bef5 program 5a2835fa %1050-%1055, CONFIRMED): 0.5 +
	// EchelleHauteur x (Rohg blue - 0.5), Rohg on the layers' coordinates with its own transform.
	// It replaces the dry factor by overlay(dry, height) in the wet term and adds height - 0.5 to
	// the puddle term. Rohg 0 or EchelleHauteur 0: the neutral 0.5.
	Rohg           uint32 // wetness_rohg_map_texture
	TransfoRohg    Transfo
	EchelleHauteur float32 // wetness_heightScale

	DecalageSediment   float32    // wetness_sediment_offset
	ProfondeurSediment float32    // wetness_sediment_depth
	CouleurSediment    [3]float32 // wetness_sediment_color
	OpaciteSediment    float32    // wetness_sediment_opacity
}

// Les noms (murmur3) des parametres de la couche d'eau.
const (
	nomMouillureMasque        = 0xdca6143e // wetness_map_texture
	nomMouillureMasqueTexture = 0xa3c5f9b6 // wetness_map_texture_texture
	nomMouillureDecalage      = 0x4d66ad0b // wetness_height_offset
	nomMouillurePrecedente    = 0x4e2cd2e4 // wetness_previous_height_influence
	nomMouillureContraste     = 0x09187749 // wetness_height_blend_contrast
	nomMouillureTeinte        = 0x7ebc18c7 // wetness_color_tint
	nomFlaqueDecalage         = 0x67e2c764 // wetness_puddle_offset
	nomFlaqueContraste        = 0x8303212c // wetness_puddle_height_blend_contrast
	nomFlaqueNormale          = 0xcfb0bca0 // wetness_puddle_normal_map_texture
	nomFlaqueNormaleTexture   = 0xecf7713c // wetness_puddle_normal_map_texture_texture
	nomFlaqueEchelleNormale   = 0xd70c1a48 // wetness_puddle_normal_map_uv_scale
	nomFlaqueDefilement       = 0x58af44e4 // wetness_puddle_panning_speed
	nomFlaqueIntensiteNormale = 0x106a9263 // wetness_puddle_normal_intensity
	nomMouillureRohg          = 0x31ffe880 // wetness_rohg_map_texture
	nomMouillureRohgTexture   = 0x7ea6bd88 // wetness_rohg_map_texture_texture
	nomMouillureEchelle       = 0x8d79c1ce // wetness_heightScale
	nomSedimentDecalage       = 0x00229983 // wetness_sediment_offset
	nomSedimentProfondeur     = 0x45cfcdbc // wetness_sediment_depth
	nomSedimentCouleur        = 0x42d07d41 // wetness_sediment_color
	nomSedimentOpacite        = 0x015afc0f // wetness_sediment_opacity
)

// textureParNoms : le bitmap et le transform qu'un materiau lie au premier des noms declares, par
// l'octet du parametre puis par son ordinal (hauteurNiveauParNoms) ; 0 sans lien.
func textureParNoms(params ParametresShader, pp postprocessLu, c lecteurConstantes, noms ...uint32) (uint32, Transfo) {
	for _, nom := range noms {
		t, ok := params[nom]
		if !ok {
			continue
		}
		if id, ok := pp.textures[t]; ok && id != 0 {
			return id, pp.transfo(t, c)
		}
		if id, ok := ordinalBitmap(pp, t); ok && id != 0 {
			return id, ordinalTransfo(pp, t, c)
		}
	}
	return 0, transfoNeutre
}

// mouillureParNoms lit la couche d'eau ; nil quand le shader ne la declare pas ou qu'aucun
// masque n'y est lie (sans masque, H = wetness_height_offset partout : non lu, inferred rare).
func mouillureParNoms(params ParametresShader, pp postprocessLu, c lecteurConstantes) *Mouillure {
	o, ok := octetParam(params, nomMouillureDecalage)
	if !ok {
		return nil
	}
	m := &Mouillure{Decalage: c.f(o)}
	m.Masque, m.TransfoMasque = textureParNoms(params, pp, c, nomMouillureMasque, nomMouillureMasqueTexture)
	if m.Masque == 0 {
		return nil
	}
	m.Normale, m.TransfoNormal = textureParNoms(params, pp, c, nomFlaqueNormale, nomFlaqueNormaleTexture)
	m.Rohg, m.TransfoRohg = textureParNoms(params, pp, c, nomMouillureRohg, nomMouillureRohgTexture)
	f := func(nom uint32, defaut float32) float32 {
		if o, ok := octetParam(params, nom); ok {
			return c.f(o)
		}
		return defaut
	}
	rgb := func(nom uint32) [3]float32 {
		if o, ok := octetParam(params, nom); ok {
			return c.rgb(o)
		}
		return [3]float32{1, 1, 1}
	}
	// The fallbacks are ad1c73c1's own shdv defaults (wetness-dxil.md section 3), for a shader that
	// declares the wetness block but not a given field.
	m.Precedente = f(nomMouillurePrecedente, 1)
	m.Contraste = f(nomMouillureContraste, 0.1)
	m.Teinte = rgb(nomMouillureTeinte)
	m.DecalageFlaque = f(nomFlaqueDecalage, 0.5)
	m.ContrasteFlaque = f(nomFlaqueContraste, 0.5)
	m.EchelleNormale = f(nomFlaqueEchelleNormale, 4)
	if o, ok := octetParam(params, nomFlaqueDefilement); ok {
		m.Defilement = [2]float32{c.f(o), c.f(o + 4)}
	}
	m.IntensiteNormal = f(nomFlaqueIntensiteNormale, 0.5)
	m.EchelleHauteur = f(nomMouillureEchelle, 0)
	m.DecalageSediment = f(nomSedimentDecalage, 0.5)
	m.ProfondeurSediment = f(nomSedimentProfondeur, 3)
	m.CouleurSediment = rgb(nomSedimentCouleur)
	m.OpaciteSediment = f(nomSedimentOpacite, 0)
	return m
}

// exportMouillure : la couche d'eau dans les extras des couches (textures deja ecrites).
func exportMouillure(m *Mouillure, masque, normale, rohg int) map[string]any {
	out := map[string]any{
		"masque": masque, "masqueEchelle": m.TransfoMasque.Echelle, "masqueDecalage": m.TransfoMasque.Decalage,
		"decalage": m.Decalage, "precedente": m.Precedente, "contraste": m.Contraste, "teinte": m.Teinte,
		"flaqueDecalage": m.DecalageFlaque, "flaqueContraste": m.ContrasteFlaque,
		"sedimentDecalage": m.DecalageSediment, "sedimentProfondeur": m.ProfondeurSediment,
		"sedimentCouleur": m.CouleurSediment, "sedimentOpacite": m.OpaciteSediment,
	}
	if normale != pasDeTexture {
		out["normale"] = normale
		out["normaleEchelle"] = m.TransfoNormal.Echelle
		out["normaleDecalage"] = m.TransfoNormal.Decalage
		out["normaleUV"] = m.EchelleNormale
		out["defilement"] = m.Defilement
		out["intensiteNormale"] = m.IntensiteNormal
	}
	if rohg != pasDeTexture && m.EchelleHauteur != 0 {
		out["rohg"] = rohg
		out["rohgEchelle"] = m.TransfoRohg.Echelle
		out["rohgDecalage"] = m.TransfoRohg.Decalage
		out["echelleHauteur"] = m.EchelleHauteur
	}
	return out
}
