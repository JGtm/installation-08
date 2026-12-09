// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/couches_macrolayer.go (infinite-library 33bd403, main 85a64c2).

// Package himap — couches_macrolayer.go : les couches des shaders OBJET macro-couches
// (6fc2a2a7, b14225bb, bbeb5a72 et apparentes ; docs/SOLVED.md "Object materials by parameter
// name", "Object materials part 3", "object-layers-2") : la couche 1 est une carte de couleur
// (l1color_texture, sur toute la surface) ; les couches 2 a 4 sont des degrades
// (l{2,3,4}topcolor/midcolor/bottomcolor, choisis par l'alpha de leur propre carte ROHG),
// ponderees par les canaux R/V/B de macromask_texture pour les rangs 1/2/3 — CONFIRME par
// instruction (dxc_dump_gamefiles_test.go, listings de 6fc2a2a7_33787c0b_pixel.txt, lignes
// ~1330-1335 : le masque, chaque canal R/V/B saturé après soustraction de son propre
// heightsubtractf3, alimente les couches 2/3/4) comme le MEME ordre canal->rang que
// shade.go's maskWeight pour les shaders de niveau — aucun échange de canal.
//
// ROOT CAUSE de la premiere tentative (82ba627, revert 16657fd, docs/SOLVED.md "Object materials
// part 4") : cette famille de shader declare le REGISTRE d'un parametre de type BITMAP comme
// l'INDICE ORDINAL de son entree dans le tableau de textures du materiau (0, 1, 2... dans l'ordre
// du fichier), PAS l'octet « emplacement » (textureOffEmplace) que les shaders de niveau/diffus
// utilisent et que nomsCouche.lit's texture() suppose. Mesure (TestDiagMacroLayerParams,
// DIAG_SHADER=6fc2a2a7, trois materiaux reels) : l1color_texture declare l'octet 9 ; aucune des
// 11 entrees de texture liees par le materiau n'a un champ emplacement egal a 9 (elles sont
// 4, 32, 92, 172, 260, 332, 408, 444, 524, 768, 936 — des octets de constantes, pas des rangs) ;
// l'entree de texture no 9 EN ORDRE BRUT (0-indexee) varie bien d'un materiau a l'autre (une
// carte de couleur, pas une texture partagee), confirmant la correspondance ordinale. Meme
// mesure pour macromask_texture : octet declare 6, entree brute no 6. `pp.textures` (indexe par
// emplacement) ne contient donc jamais d'entree a ces petits indices : `nomsCouche.lit` refusait
// systematiquement chaque couche de cette famille — pas un probleme de nom, un probleme de
// convention de registre. `postprocessLu.ordre` (decoupe.go) porte maintenant les memes
// entrees que `textures`/`transfos`, mais dans leur ordre brut, pour cette seule famille ;
// aucun autre lecteur n'y touche (zero risque de regression sur les shaders de niveau/diffus).
//
// NON implemente ici : le melange par hauteur SHARPEN que le pixel shader calcule reellement
// (l{2,3,4}prevheight/occlheight/curvheight, l{2,3,4}contrast, heightsubtractf3, un
// macrocoh_texture partage — trace et confirme repeter sur la couche 3, docs/SOLVED.md "Object
// materials part 3/4"). Les couches 2-4 se composent ici par poids du masque seul
// (Couche.Hauteur laisse nil, le chemin partage de shade.go `w = mask * opacite`), une
// transition plus douce que celle du jeu — exactement la portee de 82ba627, dont le seul bug etait
// la resolution du registre, pas ce choix de portee. Fileter le degrade sharpene a travers le
// HauteurCouche existant (dont la forme ne correspond pas terme a terme, docs/SOLVED.md "Object
// materials part 3") reste une passe a part.
package himap

// nomsCoucheMacro sont les noms de cette famille, meme forme que nomsCouches (couches_noms.go)
// mais ses propres haches. La couche 1 (indice 0) est la « premiere » : pas d'opacite, pas de
// melange, pas de normale (la famille n'en declare pas).
var nomsCoucheMacro = [4]nomsCouche{
	{couleur: NomAnimation("l1color_texture")},
	{controle: NomAnimation("l2ROHG_texture"), normale: NomAnimation("l2normal_texture"),
		haut: NomAnimation("l2topcolor"), milieu: NomAnimation("l2midcolor"), bas: NomAnimation("l2bottomcolor"),
		opacite: NomAnimation("l2opacity"), intensiteNormale: NomAnimation("l2normalintensity")},
	{controle: NomAnimation("l3ROHG_texture"), normale: NomAnimation("l3normal_texture"),
		haut: NomAnimation("l3topcolor"), milieu: NomAnimation("l3midcolor"), bas: NomAnimation("l3bottomcolor"),
		opacite: NomAnimation("l3opacity"), intensiteNormale: NomAnimation("l3normalintensity")},
	{controle: NomAnimation("l4ROHG_texture"), normale: NomAnimation("l4normal_texture"),
		haut: NomAnimation("l4topcolor"), milieu: NomAnimation("l4midcolor"), bas: NomAnimation("l4bottomcolor"),
		opacite: NomAnimation("l4opacity"), intensiteNormale: NomAnimation("l4normalintensity")},
}

// nomL1ColorTexture est le marqueur de cette famille : aucune autre forme reconnue ne le nomme
// (mesure, docs/SOLVED.md), sa seule presence decide que couchesMacroLayer s'applique.
var nomL1ColorTexture = NomAnimation("l1color_texture")

// nomMacroMaskOrdinal est le masque macro de cette famille ; son propre nom, distinct de
// nomMasqueMacro (0xcfcbadae) que les shaders de niveau declarent sous un autre texte.
var nomMacroMaskOrdinal = NomAnimation("macromask_texture")

// couchesMacroLayer lit les couches de cette famille quand le shader declare l1color_texture ;
// nil sinon, ou quand le materiau ne lie aucune des quatre couches.
func couchesMacroLayer(params ParametresShader, pp postprocessLu) *Couches {
	if _, ok := params[nomL1ColorTexture]; !ok {
		return nil
	}
	c := lecteurConstantes(pp.constantes)
	out := &Couches{JeuUV: jeuUVNiveau}
	if o, ok := params[nomMacroMaskOrdinal]; ok {
		if id, bound := ordinalBitmap(pp, o); bound {
			out.Masque = id
		}
	}
	for i, n := range nomsCoucheMacro {
		if k, ok := coucheMacroOrdinale(n, params, pp, c, i == 0); ok {
			k.Rang = i
			out.Couches = append(out.Couches, k)
		}
	}
	if len(out.Couches) == 0 {
		return nil
	}
	return out
}

// ordinalBitmap resout la VALEUR d'un parametre bitmap a l'indice ordinal `o` que le shader
// declare (voir le commentaire d'en-tete) : l'entree no `o`, dans l'ordre brut du bloc des
// textures du postprocess, et non pp.textures (indexe par emplacement).
func ordinalBitmap(pp postprocessLu, o int) (uint32, bool) {
	if o < 0 || o >= len(pp.ordre) {
		return 0, false
	}
	id := pp.ordre[o].bitmap
	return id, id != 0 && id != 0xFFFFFFFF
}

// ordinalTransfo rend la transformation de coordonnees de l'entree ordinale `o` (meme registre
// que pp.transfos porterait pour son emplacement, lu directement depuis l'entree brute).
func ordinalTransfo(pp postprocessLu, o int, c lecteurConstantes) Transfo {
	if o < 0 || o >= len(pp.ordre) {
		return transfoNeutre
	}
	r := pp.ordre[o].registre
	if r < 0 {
		return transfoNeutre
	}
	return c.transfo(r * tailleRegistre)
}

// coucheMacroOrdinale lit une couche de cette famille : ses cartes par l'indice ordinal
// (ordinalBitmap/ordinalTransfo) ; ses autres champs (degrade, opacite, melange, intensite de
// normale) comme nomsCouche.lit (octetParam/c.rgb) — pour cette famille, seule la convention des
// parametres de type BITMAP differe ; un octet de constantes reste un octet de constantes.
func coucheMacroOrdinale(n nomsCouche, params ParametresShader, pp postprocessLu, c lecteurConstantes, premiere bool) (Couche, bool) {
	texture := func(nom uint32) (uint32, Transfo, bool) {
		o, ok := params[nom]
		if nom == 0 || !ok {
			return 0, transfoNeutre, false
		}
		id, bound := ordinalBitmap(pp, o)
		if !bound {
			return 0, transfoNeutre, false
		}
		return id, ordinalTransfo(pp, o, c), true
	}
	k := Couche{Opacite: 1}
	switch {
	case n.aTexture(texture, n.couleur):
		k.Sorte = CoucheCouleur
		k.Bitmap, k.Transfo, _ = texture(n.couleur)
		k.Teinte = [3]float32{1, 1, 1}
		k.Normale, k.TransfoNormale, _ = texture(n.normale)
		k.Controle, k.TransfoControle, _ = texture(n.controle)
	case n.aTexture(texture, n.controle):
		k.Sorte = CoucheDegrade
		k.Bitmap, k.Transfo, _ = texture(n.controle)
		k.Controle, k.TransfoControle = k.Bitmap, k.Transfo
		k.Normale, k.TransfoNormale, _ = texture(n.normale)
	default:
		return Couche{}, false
	}
	if k.Sorte == CoucheDegrade {
		for _, d := range []struct {
			nom  uint32
			dest *[3]float32
		}{{n.haut, &k.Haut}, {n.milieu, &k.Milieu}, {n.bas, &k.Bas}} {
			if o, ok := octetParam(params, d.nom); ok {
				*d.dest = c.rgb(o)
			}
		}
	}
	if o, ok := octetParam(params, n.intensiteNormale); ok {
		k.IntensiteNormale = min(max(c.f(o), 0), intensiteNormaleMax)
	}
	if !premiere {
		n.litFondu(&k, params, c)
	}
	return k, true
}
