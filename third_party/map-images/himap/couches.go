// Package himap — couches.go : les couches colorees d'un materiau, de quoi colorer un mur.
//
// Un shader de niveau (`layered level`) empile jusqu'a quatre COUCHES sur une surface ; un
// MASQUE MACRO, lu sur le 2e jeu de coordonnees, dit ou chaque couche recouvre la premiere
// (vert : couche 2, bleu : couche 3, alpha : couche 4). Les textures de couche se repetent sur
// le 3e jeu. Trois sortes de couches :
//
//   - `rohm` : une carte de couleur multipliee par une teinte ;
//   - `rohg` : pas de couleur ; l'alpha de la carte de controle choisit dans un degrade a trois
//     teintes (0 : bas, 0,5 : milieu, 1 : haut ; LOCAL-CHANGE (infinite-theater-3d): corrected to
//     Ekur's ColorMixer, the text said 0 : haut) ;
//   - `nnhg` : comme `rohg`, l'alpha de sa carte « packee » portant le degrade.
//
// Les couches se lisent par les noms des parametres du shader (couches_noms.go). Les shaders
// DIFFUS (une seule carte de couleur sur le 1er jeu) n'ont pas ces noms : leur emplacement et
// l'octet de leur teinte viennent de `TheHaloArchive/ekur` (`ekur_materials`).
//
// Relief : chaque couche porte une carte normale tangente (deux canaux R, V ; pour `nnhg`, les
// R, V de sa carte packee) et une carte de controle dont le vert est l'occlusion (`rohm` : carte
// a part ; `rohg` : sa carte de degrade ; `nnhg` : aucune, occlusion 1). Non lus : la hauteur
// (melange par relief) et les cartes « macro » (normale et controle partages entre materiaux,
// des motifs generiques et non un relief cuit par surface).
package himap

import (
	"encoding/binary"
	"math"
)

// SorteCouche dit d'ou vient la couleur d'une couche.
type SorteCouche int

const (
	// CoucheCouleur : carte de couleur x teinte (`rohm`).
	CoucheCouleur SorteCouche = iota
	// CoucheDegrade : degrade haut / milieu / bas choisi par l'alpha d'une carte (`rohg`, `nnhg`).
	CoucheDegrade
)

// Transfo : la transformation des coordonnees d'une texture, uv' = uv * Echelle + Decalage.
type Transfo struct {
	Echelle  [2]float32
	Decalage [2]float32
}

// Couche est une couche lue : la texture qui porte sa couleur (carte de couleur, ou carte dont
// l'alpha choisit dans le degrade) et sa transformation (sur le 3e jeu), ses teintes LINEAIRES,
// son mode de melange (0 : remplace, 1 : superpose), son opacite, et son relief.
type Couche struct {
	// LOCAL-CHANGE (infinite-theater-3d): dielectric reflectance at normal incidence, nil when
	// undeclared; the switches that keep the roughness or the metal below (couches_speculaire.go).
	F0           *float32
	SansRugosite bool
	SansMetal    bool
	Hauteur      *HauteurCouche
	Matiere      *MatiereCouche
	Sorte        SorteCouche
	Bitmap       uint32
	Transfo      Transfo
	// Teinte : multiplicateur de la carte de couleur (CoucheCouleur).
	Teinte [3]float32
	// Haut, Milieu, Bas : le degrade (CoucheDegrade).
	Haut, Milieu, Bas [3]float32
	// IndiceRouge (CoucheDegrade) : l'indice du degrade est le ROUGE de la carte de controle,
	// pas son alpha. Les shaders de vegetation (forme sans carte de couleur de nomsSurfaces)
	// portent le degrade en rouge : leur alpha est constant (carte opaque).
	IndiceRouge bool
	// IndiceVert (LOCAL-CHANGE (infinite-theater-3d, onyx)) (CoucheDegrade): the gradient index is
	// the control map's GREEN, its red the roughness (Breaker's frigate hull d2905ea3 and Deadlock's
	// family 20277774: base_control_map R roughness, G gradient index; infinite-library
	// breaker-frigate-shader.md sections 3 and 10).
	IndiceVert bool
	// ControleTouffe (LOCAL-CHANGE (infinite-theater-3d, onyx)): the control map is a clump
	// shader's (couches_touffe.go): R roughness, G cavity, B thickness, A the gradient index from
	// the top (0) to the bottom (1). Exported with the role imageControleTouffe.
	ControleTouffe bool
	// NormaleAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx)): the normal map's alpha is read (a
	// Forge foliage shader's nnrt.a, Translucidite.normaleAlpha): exported kept (imageNormaleAlpha, or
	// the raw BC7 blocks) instead of opaque.
	NormaleAlpha bool
	Melange      int
	Opacite      float32
	// Normale : carte normale tangente (X, Y en R, V ; 0 : aucune), son intensite et son mode de
	// melange (0 : remplace le relief des couches dessous, 1 : s'y ajoute).
	Normale          uint32
	TransfoNormale   Transfo
	IntensiteNormale float32
	MelangeNormale   int
	// Controle : carte dont le vert porte l'occlusion (0 : aucune, occlusion 1).
	Controle        uint32
	TransfoControle Transfo
	// ControleUV2 (LOCAL-CHANGE (infinite-theater-3d, onyx)): the base layer's second control map,
	// on the macro mask's coordinates, height-blended with Controle (couches_hauteur.go
	// controleUV2ParNoms). nil when the material binds none.
	ControleUV2 *ControleUV2
	// Rang (LOCAL-CHANGE (infinite-theater-3d)): the layer's number in the level template, minus
	// one (0..3). A shader may skip a template layer (Live Fire's boulders declare layers 1, 2
	// and 4); the macro mask channel and the height blend index follow the template number, not
	// the position in Couches. 0 for forms outside the template.
	Rang int
	// HorsGabarit (LOCAL-CHANGE (infinite-theater-3d, onyx)): a layer outside the level template
	// added in front of it (the Forerunner base, couches_forerunner.go), whose Rang 0 is not
	// template layer 1.
	HorsGabarit bool
	// JeuUV (LOCAL-CHANGE (infinite-theater-3d, onyx)): the UV set this layer's own samples read
	// when it differs from Couches.JeuUV, nil otherwise. From the shader's pixel program
	// (jeuxParCoucheParShader, the Library's TestLayerUVSetCensus): 9a933a15 samples layer 1 on
	// TEXCOORD2 (set 2) and layer 2 on TEXCOORD0.xy (set 0).
	JeuUV *int
	// ControleASG (LOCAL-CHANGE (infinite-theater-3d)): `Controle` is a Forge material's ASG
	// texture (ambient occlusion in red), not a level control map (couches_style.go).
	ControleASG bool
	// ControleMetalBleu (LOCAL-CHANGE (infinite-theater-3d)): `Controle`'s metal source is its own
	// BLUE channel, not the alpha every other control map uses (diffusGenerique, couches.go;
	// 41bbd6ad DXIL CONFIRMED, shbc 6bae86df pixel L716-722). Exported with imageControleBleu,
	// which bakes the control image's red slot from the source blue instead of the source alpha.
	ControleMetalBleu bool
	// NormaleObjet (LOCAL-CHANGE (infinite-theater-3d)): `Normale` is a Forge material's own
	// normal map, unwrapped once over the object on UV1 like its masks, not a repeated detail map.
	NormaleObjet bool
	// Bombe (LOCAL-CHANGE (infinite-theater-3d, onyx)): the layer's texture bombing (a terrain
	// palette entry, terrain_melange.go); nil when the layer repeats its maps as they are.
	Bombe *BombeCouche
	// HauteurTerrain (LOCAL-CHANGE (infinite-theater-3d, onyx)): the layer's settings in the terrain
	// composite's height blend between layers (HauteurTerrain); nil outside a terrain.
	HauteurTerrain *HauteurTerrain
}

// HauteurTerrain (LOCAL-CHANGE (infinite-theater-3d, onyx)) is a terrain layer's place in the
// terrain composite's blend between layers (shader 30b9beec, pixel program 66a7b3c0, its layer
// loop, read 2026-12-01 from the Library's DXIL sweep). The layers run in palette order, each
// where its mask (a bilinear sample of the layer's own mask texture) is above 0, with a running
// height H that starts at -10:
//
//	h = mask - 0.5 + (blue - 0.5) x Echelle      (blue: the packed map's raw blue, bombed)
//	t = saturate((h - H) x 0.5 / Largeur + 0.5) x saturate(mask x 50)
//	H = lerp(H, h, t); the surface (color, normal, roughness...) = lerp(surface, layer, t)
//
// so a soft mask edge becomes the contour of the packed map's relief.
type HauteurTerrain struct {
	Echelle float32 // Material Layer Data +12
	Largeur float32 // +72 (+64.z); 0 is a hard step (the game divides by it as is)
}

// BombeCouche (LOCAL-CHANGE (infinite-theater-3d, onyx)) is a terrain layer's texture bombing, as
// the terrain composite program draws it (shader 30b9beec, pixel program 66a7b3c0 lines 905-1084,
// read 2026-12-01 from the Library's DXIL sweep): each of the layer's maps is read at four taps,
// its coordinate's cell (ceil) and the next ones along v, u and both, each shifted by a hash of its
// cell times Amplitude, and blended by frac(uv)^Contraste along v, u and both. With Hauteur the
// next tap shows only where its height (the packed map's raw blue) stands above the blend so far.
// The packed, color and normal maps share the weights; each takes its offsets from its own cells.
type BombeCouche struct {
	Amplitude float32 // Material Layer Data +192
	Contraste float32 // +196
	Hauteur   bool    // flags +204, bit 1 (bit 0 turns the bombing on)
}

// HauteurNiveau (LOCAL-CHANGE (infinite-theater-3d, onyx)) : la source de hauteur de la couche de
// base d'un shader de niveau dont la couche 1 ne porte pas de layer1_heightscale : elle tire sa
// hauteur d'une texture « coh » (DXC traces des programmes f0399499 (7e1afa31) et 7ac74a0a
// (3ee58c8d), 2026-11-25). Variante : "coh" (layer1_height_scale) ou "macro"
// (macro_height_scale). Texture est le bitmap que le materiau lie au registre du parametre de la
// texture (« coh ») ; son nom est le transform du trace moins "_transform" (couches_hauteur.go).
type HauteurNiveau struct {
	Variante         string
	Texture          uint32
	Transfo          Transfo
	Echelle          float32 // layer1_height_scale / macro_height_scale
	IntensiteNormale float32 // layer1_normal_intensity / macro_normal_intensity
}

// Couches : le masque macro (0 : absent, la premiere couche couvre tout) et les couches dans
// l'ordre du shader.
type Couches struct {
	Masque  uint32
	Couches []Couche
	// HauteurNiveau (LOCAL-CHANGE (infinite-theater-3d, onyx)) : la source de hauteur de la couche
	// de base par une texture « coh », lue quand la couche 1 ne porte pas de layer1_heightscale
	// (HauteurNiveau, couches_noms.go). nil sinon.
	HauteurNiveau *HauteurNiveau
	// JeuUV : le jeu de coordonnees des couches (2 pour un shader de niveau, 0 pour un diffus).
	JeuUV int
	// EtirementObjet (LOCAL-CHANGE (infinite-theater-3d, onyx)): the layers' coordinates are
	// stretched by the placed object's own scale, as the Forge style shaders do (forge_uv_mod_method
	// 0: uv = (UV0 - 0.5) * s + 0.5, s the world length of the vertex's unit object tangent and
	// bitangent; 7705398e pixel 41fe438c lines 1010-1203, vertex c62dd74f TEXCOORD5.xy). Set on
	// every Forge style material (couches_style.go); the masks on UV1 are not stretched.
	EtirementObjet bool
	// NormaleBase (LOCAL-CHANGE (infinite-theater-3d, onyx)): a Forge style material's own normal
	// map (base_normal_map, on UV1), added once in xy over the layers' normal chain, z rebuilt
	// (db8cbebb pixel program 6020912e L2448-2456, L2592-2619); 0 without one.
	NormaleBase uint32
	// Style (LOCAL-CHANGE (infinite-theater-3d)): a Forge style material's mask, composed from
	// its own textures on the layers' coordinates (couches_style.go); `Masque` is then unused.
	Style *MasqueStyle
	// Detail (LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library ef1eda7): the
	// shader's global detail block (detail_nnhg_map + top/mid/bottom colors + normal intensity +
	// roughness white/black, couches_noms.go detailParNoms), read once per material. nil when the
	// shader does not declare it or no map binds it (shader defaults included, 2070804). Always full
	// coverage, overlaid (Melange/MelangeNormale 1) over the template layers' result.
	Detail *Couche
	// Mouillure (LOCAL-CHANGE (infinite-theater-3d, onyx)): the wetness layer on top of the stack
	// (couches_mouillure.go, infinite-library wetness-dxil.md). nil when the shader declares none
	// or binds no mask.
	Mouillure *Mouillure
	// Traitement (LOCAL-CHANGE (infinite-theater-3d, onyx)): the material processing kind its
	// shader's programs name (`k_MaterialProcessing<kind>`: "Default", "CompositeDefault",
	// "VirtualTextureDefault", couches_traitement.go); "" when none was read. The two kinds blend
	// the template layers on height differently (infinite-library composite-dxil.md, last section).
	Traitement string
	// Translucidite (LOCAL-CHANGE (infinite-theater-3d, onyx)): the foliage translucency constants
	// of a clump shader that writes them (couches_translucidite.go); nil elsewhere.
	Translucidite *Translucidite
	// RugositeDistance (LOCAL-CHANGE (infinite-theater-3d, onyx)): a clump shader's far roughness
	// and the distances it blends over (couches_touffe.go); nil elsewhere.
	RugositeDistance *RugositeDistance
	// MacroControle (LOCAL-CHANGE (infinite-theater-3d, onyx)): the level template's macro control
	// map on mesh UV0, the last step of its roughness, occlusion and metal after the layers' blend
	// (couches_macrocontrole.go); nil when the material binds none.
	MacroControle *MacroControle
}

// Jeux de coordonnees des couches : shaders de niveau sur le 3e, diffus sur le 1er (ekur ne
// nomme aucun jeu pour eux, Blender prend alors le premier).
const (
	jeuUVNiveau         = 2
	jeuUVDiffus         = 0
	sansTeinte          = -1
	intensiteNormaleMax = 4
)

// diffus : l'emplacement de la carte de couleur et l'octet de sa teinte (sansTeinte : aucune).
// LOCAL-CHANGE (infinite-theater-3d): the two template diffuse shaders also read layer 1.
type diffus struct{ emplacement, teinte int }

// shadersDiffus : les shaders diffus lus. Les commentaires portent le nom ekur.
var shadersDiffus = map[uint32]diffus{
	// diffuse
	0x41bbd6ad: {0, sansTeinte},
	0x0325d014: {0, sansTeinte},
	0x14499d29: {0, sansTeinte},
	0x5a4ba711: {0, sansTeinte},
	0x9337a7cc: {0, sansTeinte},
	// diffuse_billboard
	0x7a8173f8: {96, sansTeinte},
	// diffuse_emissive
	0x3c7906af: {96, 84},
	// diffuse_decal
	0x9dc21e00: {96, 0},
	0x62bacd30: {96, 0},
	0xa7109630: {96, 0},
	0xa9187cb5: {96, 0},
	0x7c525e14: {96, 0},
	// diffuse_si
	0xc1505561: {20, 48},
	0x9d1387c5: {20, 48},
}

// diffusGenerique (LOCAL-CHANGE (infinite-theater-3d)): the "diffuse" sub-family of shadersDiffus
// whose own cbuffer declares a generic control_map_texture + metallic_white/black +
// roughness_white/black + normal_map_texture (not the level template's layer1_* names), confirmed
// on 41bbd6ad's DXIL (shbc 6bae86df pixel, $Globals, L84-109) and coverage-mat.md's "27 materials,
// all on colorMapped()'s plain diffuseShaders" (the Library, 2026-11-26).
var diffusGenerique = map[uint32]bool{
	0x41bbd6ad: true,
	0x0325d014: true,
	0x14499d29: true,
	0x5a4ba711: true,
	0x9337a7cc: true,
}

// Les noms des parametres generiques du groupe diffusGenerique (StringID, go run ./cmd/libtool
// hash <nom>, CONFIRMED against the $Globals layout).
const (
	nomControleGenerique      = 0xb9aa63f3 // control_map_texture
	nomRugositeBlancGenerique = 0x514716b8 // roughness_white
	nomRugositeNoirGenerique  = 0x3d3e454f // roughness_black
	nomNormaleGenerique       = 0x9d5cd716 // normal_map_texture
)

// couchesDuMateriau : un shader diffus par la table, tout autre par les noms de ses parametres.
// nil quand le materiau ne lie aucune texture de couche.
func couchesDuMateriau(shader uint32, shaders LecteurShaders, pp postprocessLu) *Couches {
	if d, ok := shadersDiffus[shader]; ok {
		var params ParametresShader
		// LOCAL-CHANGE (infinite-theater-3d): the plain diffuse family (41bbd6ad and siblings) also
		// needs its named parameters, for the control_map_texture/metallic/roughness/normal_map
		// read in diffus.couches (couchesControleGenerique below).
		if (shader == 0x7a8173f8 || shader == 0x3c7906af || diffusGenerique[shader]) && shaders != nil {
			params = shaders(shader)
		}
		return d.couches(pp, params)
	}
	params := shaders(shader)
	if params == nil {
		return nil
	}
	if shader == 0xd2905ea3 {
		// Breaker's frigate hull: the base gradient on base_control_map, indexed by its GREEN
		// (infinite-library breaker-frigate-shader.md, 3426468). The overlays (edge wear, burnt,
		// char, rust, layer 5's dust on upward faces) are decoded there but not read yet.
		base := nomsCouche{controle: 0xc077e7ba, normale: 0x87794a55, haut: 0x17986f67, milieu: 0x997879ce, bas: 0x9e4aff11, intensiteNormale: 0xbfd10cd8, indiceVert: true}
		if layer, ok := base.lit(params, pp, lecteurConstantes(pp.constantes), true, true); ok {
			return &Couches{JeuUV: jeuUVDiffus, Couches: []Couche{layer}}
		}
	}
	out := couchesParNoms(params, pp)
	// LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library decode/layer-uv-streams:
	// the template layers' UV set is the one the shader's own pixel program samples them on
	// (docs/research/layer-uv-streams.md): set 2 for most level shaders, set 1 or 0 for some
	// (68dc3af4, Live Fire's rock walls, reads its layers and mask on set 1).
	if out != nil && out.JeuUV == jeuUVNiveau && out.Style == nil {
		out.JeuUV = jeuCouchesDuShader(shader, jeuUVNiveau)
		jeuxDesCouches(shader, out)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): see Couches.Translucidite.
	if out != nil {
		out.Translucidite = translucideParNoms(shader, params, lecteurConstantes(pp.constantes))
		if out.Translucidite == nil {
			out.Translucidite = translucideForge(shader, params, pp, lecteurConstantes(pp.constantes))
			if out.Translucidite.normaleAlpha() && len(out.Couches) > 0 {
				out.Couches[0].NormaleAlpha = true
			}
		}
	}
	return out
}

func (d diffus) couches(pp postprocessLu, params ParametresShader) *Couches {
	id, ok := pp.textures[d.emplacement]
	if !ok {
		return nil
	}
	// LOCAL-CHANGE (infinite-theater-3d): port the Library's diffuse template reader.
	g := nomsCouches[0]
	if o, ok := params[g.couleur]; ok && o == d.emplacement {
		if k, ok := g.lit(params, pp, lecteurConstantes(pp.constantes), true, false); ok {
			litSpeculaire(&k, 0, params, lecteurConstantes(pp.constantes)) // LOCAL-CHANGE: Library F0
			if o, ok := params[g.teinte]; !ok || o < 0 || o+12 > len(pp.constantes) {
				k.Teinte = [3]float32{1, 1, 1}
			}
			return &Couches{JeuUV: jeuUVDiffus, Couches: []Couche{k}}
		}
	}
	k := Couche{Sorte: CoucheCouleur, Bitmap: id, Transfo: transfoNeutre, Teinte: [3]float32{1, 1, 1}, Opacite: 1}
	if d.teinte != sansTeinte {
		k.Teinte = lecteurConstantes(pp.constantes).rgb(d.teinte)
	}
	// LOCAL-CHANGE (infinite-theater-3d): diffusGenerique's own control map, metal/roughness and
	// normal map, by its generic parameter names (not the level template's layer1_* ones g.lit
	// looks for above). DXIL (41bbd6ad shbc 6bae86df pixel, CONFIRMED L716-722, L745-746):
	// roughness = control.R x roughness_white + roughness_black, metal = control.B x
	// metallic_white + metallic_black, occlusion = min(control.G, a screen-space AO never read
	// here). The viewer's existing control pipeline remaps roughness by a Blanc/Noir lerp and
	// takes metal raw (MetalBrut) from the baked control image's own red slot; Couche.ControleMetalBleu
	// bakes that red slot from the source BLUE channel instead of alpha, so the raw metal the
	// viewer already reads is the real per-pixel metal, not a flat constant. OPEN: the per-pixel
	// metal keeps the raw control byte, not exactly metallic_white/black's affine remap (those
	// constants are near 0.95/1 and 0.05/0 on every material read so far, coverage-mat.md).
	if params != nil {
		c := lecteurConstantes(pp.constantes)
		if o, ok := octetParam(params, nomControleGenerique); ok {
			if ctl, okTex := pp.textures[o]; okTex && ctl != 0 {
				k.Controle = ctl
				k.TransfoControle = pp.transfo(o, c)
				k.ControleMetalBleu = true
				rw, okRW := octetParam(params, nomRugositeBlancGenerique)
				rb, okRB := octetParam(params, nomRugositeNoirGenerique)
				if okRW && okRB {
					k.Matiere = &MatiereCouche{Blanc: c.f(rw), Noir: c.f(rb), MetalBrut: true}
				}
			}
		}
		if o, ok := octetParam(params, nomNormaleGenerique); ok {
			if n, okTex := pp.textures[o]; okTex && n != 0 {
				k.Normale = n
				k.TransfoNormale = pp.transfo(o, c)
				k.IntensiteNormale = 1
			}
		}
	}
	return &Couches{JeuUV: jeuUVDiffus, Couches: []Couche{k}}
}

// lecteurConstantes lit le tableau de constantes du postprocess ; hors du tableau, zero.
type lecteurConstantes []byte

func (c lecteurConstantes) u32(o int) uint32 {
	if o < 0 || o+4 > len(c) {
		return 0
	}
	return binary.LittleEndian.Uint32(c[o:])
}

func (c lecteurConstantes) f(o int) float32 {
	v := math.Float32frombits(c.u32(o))
	if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
		return 0
	}
	return v
}

// rgb lit une teinte lineaire, bornee a [0, 1].
func (c lecteurConstantes) rgb(o int) [3]float32 {
	var out [3]float32
	for i := range out {
		out[i] = min(max(c.f(o+4*i), 0), 1)
	}
	return out
}

// mode lit un mode de melange : 0 (remplace) ou 1 (superpose, ou s'ajoute pour une normale).
func (c lecteurConstantes) mode(o int) int {
	return min(max(int(int32(c.u32(o))), 0), 1)
}

var transfoNeutre = Transfo{Echelle: [2]float32{1, 1}}

// transfo lit (echelle x, echelle y, decalage x, decalage y) ; une echelle nulle vaut 1.
func (c lecteurConstantes) transfo(o int) Transfo {
	t := Transfo{Echelle: [2]float32{c.f(o), c.f(o + 4)}, Decalage: [2]float32{c.f(o + 8), c.f(o + 12)}}
	for i, v := range t.Echelle {
		if v == 0 {
			t.Echelle[i] = 1
		}
	}
	return t
}
