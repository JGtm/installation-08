// Package himap — materiaux.go : le tag `mat ` (material), ce qu'une part de maillage dessine.
//
// CHAINE :
//
//	instance du sbsp -> per Instance Material Block (Instance.Materiaux)
//	part d'un LOD -> rang dans cette liste (PartMaillage.Materiau) -> tag `mat `
//
// Les offsets du root struct viennent de `Gravemind2401/Reclaimer`
// (`Reclaimer.Blam/Blam/HaloInfinite/MaterialTag.cs`) ; les trois champs tag-block qu'il
// declare (44, 64, 116) sont exactement ceux que la struct-table de nos tags designe. Le mode
// de melange, lui, est a +60 du postprocess et non a +64 comme chez Reclaimer : mesure sur les
// 1 215 materiaux de Recharge, +60 porte un entier de l'enum et +56/+64 le remplissage 0xBC.
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"fmt"
	"io/fs"
	"log/slog"
	"path/filepath"
)

// GroupeMateriau : le groupe de tag des materiaux.
const GroupeMateriau = "mat "

// Offsets du tag `mat `.
const (
	matOffShader      = 16  // reference de tag du shader de materiau (GlobalID a +8)
	matOffPostprocess = 64  // tag-block `postprocess definitions`
	postprocessStride = 160 // un enregistrement de ce bloc
	// postOffMelange (LOCAL-CHANGE (infinite-theater-3d)): `alpha blend mode` is the byte at +84 of
	// the postprocess record (also at +0x68 of the root). +60, read before, is the element count
	// of the `function parameters` block: materials with an animated parameter (the weapon pads'
	// glow) read as additive. The byte at +84 matches Ekur's alpha_blend_mode on all 47,832
	// materials of its export.
	postOffMelange     = 84
	melangeInconnuBrut = -1
	// matOffDrapeaux : drapeaux de rendu du root (u16). Le bit drapeauPasseTransparente marque
	// les materiaux que le moteur dessine dans sa passe transparente : vitres refractives (dont le
	// mode de melange reste opaque, la refraction tenant lieu de transparence) et decalques.
	matOffDrapeaux           = 0x68
	drapeauPasseTransparente = 0x10
	// nomVerre : un parametre du bloc « verre » d'un shader (six noms toujours declares ensemble,
	// une carte liee et trois reglages) ; un shader qui le declare dessine une vitre.
	nomVerre = 0x18947020
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the see-through parameters of a layered shader.
	// `transparency` (a constant) and `alpha_map_texture` (a texture) are declared by the shaders
	// whose alpha-blended materials the game draws over what is behind them (Recharge's long hall
	// pane films, its attic windows), never by the layered shaders of opaque walls.
	nomTransparence = 0x86a412d9 // transparency
	nomCarteAlpha   = 0xaa8e74ef // alpha_map_texture
)

// ModeMelange est le `alpha blend mode` d'un materiau, enum du moteur (Reclaimer
// `Halo5.AlphaBlendMode`, inchange sur les rangs observes).
type ModeMelange int

// Rangs de l'enum observes sur les cartes. Tout rang non nul se superpose a ce qui est
// derriere : vitre, carte lumineuse, decalque. Seul l'opaque masque.
const (
	MelangeOpaque ModeMelange = iota
	MelangeAdditif
	MelangeMultiplie
	MelangeAlpha
	MelangeDoubleMultiplie
	MelangeAlphaPremultiplie
	MelangeMaximum
)

// Decal ranks of the enum (LOCAL-CHANGE (infinite-theater-3d), names from Ekur's export). Their
// blending is not read: they keep the opaque drawing they had while the blend mode was misread
// as zero.
const (
	melangeDecalAlpha    ModeMelange = 19
	melangeDecalOpaque   ModeMelange = 23
	melangeDecalAoOpaque ModeMelange = 68
	melangeDecalAoAlpha  ModeMelange = 69
)

// Materiau est ce qu'on sait lire d'un tag `mat `.
type Materiau struct {
	ID uint32
	// Shader est le GlobalID du shader de materiau : deux materiaux qui le partagent sont
	// dessines par le meme programme (verre, metal, terrain...).
	Shader uint32
	// Melange vaut melangeInconnuBrut quand le tag n'a pas de postprocess lisible.
	Melange ModeMelange
	// PasseTransparente : le moteur le dessine dans sa passe transparente (matOffDrapeaux).
	PasseTransparente bool
	// Verre : son shader declare le bloc verre (nomVerre).
	Verre bool
	// Transparence (LOCAL-CHANGE (infinite-theater-3d, onyx)): the material's `transparency`
	// constant when its shader declares one (nomTransparence), nil otherwise.
	Transparence *float32
	// CarteAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx)): its shader declares an
	// `alpha_map_texture` (nomCarteAlpha).
	CarteAlpha bool
	// AlphaFilm (LOCAL-CHANGE (infinite-theater-3d, onyx)): the alpha recipe of a film shader
	// (film_alpha.go, shadersAlphaFilm), nil for any other shader.
	AlphaFilm *AlphaFilm
	// VerreOpacite (LOCAL-CHANGE (infinite-theater-3d, onyx)): the glass shader's opacity and color
	// (verre_opacite.go, shadersVerreOpacite), nil for any other shader.
	VerreOpacite *VerreOpacite
	// CouvertureFilm (LOCAL-CHANGE (infinite-theater-3d, onyx)): the mean of that alpha over its
	// alpha map, set once the map is read (calculeCouverturesFilms); nil before, or without one.
	CouvertureFilm *float32
	// VerreCouches (LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-12-05): the alpha recipe of the
	// layered transparent glass d6e5b80a (verre_couches.go), nil for any other shader; such a
	// material is never opaque and keeps its layers. CouvertureVerre: the mean of its alpha over
	// its alpha map (calculeCouverturesFilms), nil before the map is read.
	VerreCouches    *AlphaFilm
	CouvertureVerre *float32
	// Decoupe : le masque dont les pixels sous le seuil ne sont pas dessines (grilles, toles
	// perforees). nil quand le shader n'en a pas, ou n'est pas dans `rolesShaders`.
	Decoupe *Decoupe
	// Couches : les couches colorees du materiau (couches.go, couches_noms.go). nil quand son
	// shader n'en declare aucune que le materiau lie.
	Couches *Couches
	// Emissif : la lumiere propre du materiau (emissif.go). nil quand le shader n'est pas dans
	// `shadersEmissifs` ou que le materiau est eteint.
	Emissif *Emissif
	// Pochoir : couleur lineaire et opacite d'un decalque pochoir, nil sans constantes lisibles.
	Pochoir *Pochoir
	// TeinteDecal (LOCAL-CHANGE (infinite-theater-3d, onyx)): the shader's decal_tint_color, linear
	// RGB, nil when it declares none (teinteDecalDuShader).
	TeinteDecal *[3]float32
	// MasqueDecal and OpaciteDecal (LOCAL-CHANGE (infinite-theater-3d, onyx)): a layered decal's
	// coverage mask (macro_mask_map_texture, its red channel) and its decal_opacity, on the shaders
	// whose program is traced (decal.go masqueDecalDuShader); 0 and nil otherwise.
	MasqueDecal  uint32
	OpaciteDecal *float32
	// Surface : les images d'un materiau de surface dure (surface_dure.go). nil pour un autre shader.
	Surface *SurfaceDure
	// Zones (LOCAL-CHANGE (infinite-theater-3d)): a Forge style material's zones, which an
	// object's own Forge style repaints (couches_style.go, styles_forge.go); nil otherwise.
	Zones *ZonesStyle
	// Decal (LOCAL-CHANGE (infinite-theater-3d, onyx)): what a sheet-family decal draws (decal.go);
	// nil for any other material.
	Decal *Decal
	// Hologramme (LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library
	// e3eca56d): an energy blade's own Hologram material (hologram.go); nil for any other
	// material (including a hilt of the same shader family, which this pass does not read).
	Hologramme *Hologramme
	// Eau (LOCAL-CHANGE (infinite-theater-3d, onyx)): a water material's decode (eau.go); nil for
	// a shader outside shadersEau.
	Eau *Eau
}

// Decoupe est un masque de decoupe alpha : la texture, sa transformation de coordonnees
// (uv' = uv * echelle + decalage), le reglage de la valeur lue (a' = a^Puissance + Ajout) et
// le seuil sous lequel un pixel est jete.
type Decoupe struct {
	Bitmap    uint32
	Echelle   [2]float32
	Decalage  [2]float32
	Puissance float32
	Ajout     float32
	Seuil     float32
	// AlphaSeul (LOCAL-CHANGE (infinite-theater-3d)): a cut by the texture's alpha alone (a Forge
	// ASG, a foliage atlas), the alpha being the opacity (high on a leaf: measured on Fortress's
	// ivy, plants and decals), applied only when the texture has an alpha (Ekur's use_alpha: a
	// format without one reads a full alpha here) that crosses the threshold; otherwise the
	// material stays opaque (glb.go). A Forge style material draws it through its composed style
	// mask (glb_couches.go), any other through its first layer's color.
	AlphaSeul bool
	// Noms (LOCAL-CHANGE (infinite-theater-3d, onyx)): the cut was read by its shader's field names
	// (decoupeParNoms: alpha_power, alpha_add, ac_threshold); the GLB's extras.decoupe then also
	// carries its power and add.
	Noms bool
	// Canal (LOCAL-CHANGE (infinite-theater-3d, onyx)): the texture channel the cut reads, where
	// known from the shader's own alpha-test (decoupeGenerique, decoupe.go): canalRouge=1,
	// canalVert=2, canalBleu=3, canalAlpha=4. 0, the zero value, keeps the old heuristic
	// (encodeMasque, couleurMasque: red for a one-channel texture or one whose alpha is unused,
	// alpha otherwise) for every decoupe that does not set it.
	Canal int
}

// Opaque dit si le materiau masque ce qui est derriere lui. Un materiau illisible compte
// comme opaque : c'est l'hypothese qui ne fait pas disparaitre de mur.
// LOCAL-CHANGE (infinite-theater-3d): decals draw with their layers like an opaque material, and
// so do alpha-blended materials that carry a color layer (wet asphalt, grime, stains) unless they
// are glass (`Vitre`): the viewer reads no alpha for them, and its see-through drawing is a glass
// placeholder. Drawing every such material see-through (2026-11-18) whitened Streets' wet roads
// and floors; drawing every one opaque turned Recharge's attic windows into solid slabs.
// LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29: a degrade layer counts as content too
// (coucheReelle, d6d3a266): Streets' wet asphalt (2bc7850d) has degrade layers alone and the game
// draws it solid. A see-through film (FilmDegrade: that shape, and a decoded alpha under full
// cover) is not opaque: it keeps its layers all the same (CouchesExportees) and is blended at its
// coverage (Couverture). Drawing the
// Whirlpool's films opaque with their layers put a black disc over the pool's swirl.
func (m Materiau) Opaque() bool {
	if m.decalBlend() { // LOCAL-CHANGE (infinite-theater-3d, onyx): blended from its print or color map, decal.go
		return false
	}
	switch m.Melange {
	case MelangeOpaque, melangeInconnuBrut,
		melangeDecalAlpha, melangeDecalOpaque, melangeDecalAoOpaque, melangeDecalAoAlpha:
		return true
	case MelangeAlpha, MelangeAlphaPremultiplie:
		// LOCAL-CHANGE (onyx, 2026-12-05): the layered glass d6e5b80a is blended (verre_couches.go).
		return m.coucheReelle() && !m.Vitre() && !m.FilmDegrade() && m.VerreCouches == nil
	}
	return false
}

// coucheCouleur (LOCAL-CHANGE (infinite-theater-3d)): the material carries a color layer, the
// layer an opaque surface is made of; a degrade layer alone (its control map) is not one.
func (m Materiau) coucheCouleur() bool {
	if m.Couches == nil {
		return false
	}
	for _, c := range m.Couches.Couches {
		if c.Sorte == CoucheCouleur {
			return true
		}
	}
	return false
}

// FilmDegrade (LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29): an alpha-blended material,
// not glass, whose layers are degrades alone and whose decoded alpha (film_alpha.go,
// CouvertureFilm) covers less than all of what is behind it: a film the GLB writes blended (BLEND,
// its blend mode) with its layers (CouchesExportees), at that coverage (Couverture). Recharge's
// Whirlpool films (1c0890f9, shader 2abae03b; c780a68e and its siblings, shader 1e9e7a91). The
// layer kind alone does not decide it: 9bda7983 counted every such material see-through and so took
// Streets' wet asphalt 2bc7850d (same shader 2abae03b, a degrade layer alone) off its layers. A
// material without a decoded coverage keeps the opaque drawing (d6d3a266). A decal is drawn from
// its print (decal.go), never as a film.
func (m Materiau) FilmDegrade() bool {
	if m.decalBlend() || m.Melange != MelangeAlpha && m.Melange != MelangeAlphaPremultiplie {
		return false
	}
	if m.CouvertureFilm == nil || !(*m.CouvertureFilm < 1) {
		return false
	}
	return m.coucheReelle() && !m.coucheCouleur() && !m.Vitre()
}

// couchesTransparentes (LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29): a see-through
// material that is neither glass, a decal, water, a hologram, an emitter nor a multiply rank, and
// carries decoded layers: its layers go out (CouchesExportees) and the viewer draws them blended,
// in place of the shared see-through placeholder that dropped their color (infinite-library
// sweep-blend.md, mismatch A; mapModel.ts seeThroughLayers). An alpha-blended one with layers is
// opaque or a film already.
func (m Materiau) couchesTransparentes() bool {
	if m.Couches == nil || m.Opaque() || m.Vitre() || m.decalBlend() || m.Eau != nil || m.Hologramme != nil || m.Emissif != nil {
		return false
	}
	return m.Melange != MelangeMultiplie && m.Melange != MelangeDoubleMultiplie
}

// CouchesExportees (LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29): the GLB carries the
// material's layers (`extras.couches`): a layered material drawn opaque, a see-through film
// (FilmDegrade), or another see-through layered material (couchesTransparentes). Exporting the
// layers and drawing opaque were one decision (Opaque) until then.
func (m Materiau) CouchesExportees() bool {
	return m.Couches != nil && (m.Opaque() || m.FilmDegrade() || m.couchesTransparentes() || m.VerreCouches != nil)
}
// coucheReelle (LOCAL-CHANGE (infinite-theater-3d, onyx)): the material carries decoded layer
// content, a color layer or a degrade layer. It was coucheCouleur, which counted only a color
// layer, so an alpha-blended material whose only layer is a degrade went out as a bare BLEND with
// no couches extra (infinite-library water-dxil.md §4.1(a)). Glass stays out through !Vitre(), and
// a see-through film through !FilmDegrade() (it exports its layers without drawing opaque).
func (m Materiau) coucheReelle() bool {
	if m.Couches == nil {
		return false
	}
	for _, c := range m.Couches.Couches {
		if c.Sorte == CoucheCouleur || c.Sorte == CoucheDegrade {
			return true
		}
	}
	return false
}

// Couverture (LOCAL-CHANGE (infinite-theater-3d, onyx)): how much of what lies behind an
// alpha-blended layered material it covers, for a material the GLB draws with its layers
// (Opaque) whose shader declares `transparency`: that constant times the mean alpha of its first
// layer's color map (`alphas`: bitmap -> mean alpha in 0..1), clamped to 0..1. ok false for any
// other material, which covers fully. Recharge's long hall pane films (f53539df, 5cc730a5,
// bb959f5c) cover 0.01: the game shows the mountains through them. Their color map's alpha is the
// film's streaks (mean 0.01, max 0.65); a wall's grime of the same family covers 0.28 to 1.
// Inferred from the shader's declared parameters and these values, not from its program.
// LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29: a see-through film (FilmDegrade) takes its
// coverage from couvertureFilm.
func (m Materiau) Couverture(alphas func(bitmap uint32) (float64, bool)) (float64, bool) {
	if m.FilmDegrade() {
		return m.couvertureFilm()
	}
	// LOCAL-CHANGE (onyx, 2026-12-05): the layered glass d6e5b80a, from its decoded alpha.
	if m.VerreCouches != nil {
		if m.CouvertureVerre == nil {
			return 0, false
		}
		return float64(*m.CouvertureVerre), true
	}
	if m.Transparence == nil || m.Couches == nil || len(m.Couches.Couches) == 0 || !m.Opaque() {
		return 0, false
	}
	if m.Melange != MelangeAlpha && m.Melange != MelangeAlphaPremultiplie {
		return 0, false
	}
	k := m.Couches.Couches[0]
	if k.Sorte != CoucheCouleur || k.Bitmap == 0 {
		return 0, false
	}
	a, ok := alphas(k.Bitmap)
	if !ok {
		return 0, false
	}
	return min(max(float64(*m.Transparence)*a, 0), 1), true
}

// couvertureFilm (LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29): the share of what is
// behind it that a see-through film (FilmDegrade) covers: the mean of its shader's decoded alpha
// over its alpha map (film_alpha.go, CouvertureFilm), the depth fade left out.
func (m Materiau) couvertureFilm() (float64, bool) {
	if m.CouvertureFilm == nil {
		return 0, false
	}
	return float64(*m.CouvertureFilm), true
}
// alphaMoyen: the mean alpha of a texture in 0..1; ok false for a one-channel format (no alpha).
func alphaMoyen(t Texture) (float64, bool) {
	if t.Image == nil || t.Monocanal || len(t.Image.Pix) < 4 {
		return 0, false
	}
	var s uint64
	for i := 3; i < len(t.Image.Pix); i += 4 {
		s += uint64(t.Image.Pix[i])
	}
	return float64(s) / float64(len(t.Image.Pix)/4) / 255, true
}

// melangeEcrit (LOCAL-CHANGE (infinite-theater-3d)): the blend mode the GLB carries, where a
// viewer draws any non-zero mode as see-through; a material drawn opaque writes 0, as when the
// mode was misread.
func (m Materiau) melangeEcrit() int {
	// A sheet decal (decal.go) writes 0 too: the viewer draws it from its decal flag, not as glass.
	if m.Melange != melangeInconnuBrut && (m.Opaque() || m.decalBlend()) {
		return 0
	}
	return int(m.Melange)
}

// Vitre dit si le materiau est une vitre : le constat en jeu s'il y en a un
// (`vitresConstatees`), sinon son shader est une vitre constatee (`shadersVitres`) ou declare
// le bloc verre, ou il est dessine dans la passe transparente sans couche coloree lisible. Un decalque de cette passe porte ses couches et
// reste dessine par elles.
func (m Materiau) Vitre() bool {
	// LOCAL-CHANGE (infinite-theater-3d, onyx): water is drawn with its own formula, never the
	// see-through glass placeholder (eau.go, shadersEau).
	if shadersEau[m.Shader] {
		return false
	}
	if v, ok := vitresConstatees[m.ID]; ok {
		return v
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a sheet decal of the transparent pass is a decal,
	// drawn blended from its print, not glass (decal.go).
	return shadersVitres[m.Shader] || m.Verre && m.voitAuTravers() || m.PasseTransparente && m.Couches == nil && m.Decal == nil
}

// voitAuTravers (LOCAL-CHANGE (infinite-theater-3d, onyx)): the game draws the material over what
// is behind it: a blend mode other than opaque, or the transparent pass (refractive glass keeps an
// opaque blend mode there). A shader's glass block alone does not make glass: Recharge's ff2a209d
// materials declare it with an opaque blend mode outside that pass (8bc0a3d0, 385e202f: the
// Whirlpool's slats), and the game draws them as solid metal.
func (m Materiau) voitAuTravers() bool {
	return m.Melange != MelangeOpaque && m.Melange != melangeInconnuBrut || m.PasseTransparente
}

// LecteurShaders rend les parametres declares d'un shader (couches_noms.go), nil quand il est
// illisible ou absent des modules.
type LecteurShaders func(shader uint32) ParametresShader

// LecteurDefauts rend les bitmaps par defaut des parametres bitmap d'un shader (couches_noms.go,
// DefautsShader), nil quand il n'en declare aucun ou est illisible. LOCAL-CHANGE
// (infinite-theater-3d, onyx), ported from infinite-library 2070804. Optionnel : nil garde le
// comportement d'avant.
type LecteurDefauts func(shader uint32) DefautsShader

// LitMateriau decode un tag `mat ` deja decompresse.
// LOCAL-CHANGE (infinite-theater-3d): `styles` resout les tables de style (mwsy, mwpl, mwsw)
// pour les materiaux sans couche declaree ; nil saute ce cheminement. defauts (LOCAL-CHANGE,
// onyx, infinite-library 2070804) comble les registres de texture que le materiau ne lie pas mais
// que son shader declare avec un bitmap par defaut ; nil saute ce cheminement aussi.
func LitMateriau(id uint32, tag []byte, shaders LecteurShaders, styles LecteurStyles, defauts LecteurDefauts) (Materiau, error) {
	for _, ti := range tagCandidates(tag) {
		offs, targets, err := ti.rootBlockRefs()
		if err != nil {
			continue
		}
		rb, err := ti.rootBlockIndex()
		if err != nil {
			continue
		}
		rAbs, rSize := ti.blockAbs(rb)
		if rAbs < 0 || matOffShader+refOffGlobalID+4 > rSize || rAbs+rSize > len(tag) {
			continue
		}
		m := Materiau{ID: id, Shader: uint32(u32(tag, rAbs+matOffShader+refOffGlobalID)), Melange: melangeInconnuBrut}
		if matOffDrapeaux+2 <= rSize {
			m.PasseTransparente = u16(tag, rAbs+matOffDrapeaux)&drapeauPasseTransparente != 0
		}
		_, m.Verre = shaders(m.Shader)[nomVerre]
		var pp postprocessLu
		for i, o := range offs {
			if o == matOffPostprocess {
				pp = litPostprocess(&m, ti, tag, targets[i], shaders, defauts)
			}
		}
		styleAbs, styleSize, params := blocsStyle(ti, offs, targets)
		// LOCAL-CHANGE (infinite-theater-3d) : un materiau sans aucune surface liee (ni couche
		// du shader, ni surface dure) lit ses couches dans ses styles (couches_style.go).
		if m.Couches == nil && m.Surface == nil && m.Opaque() && styleAbs >= 0 && styles != nil {
			var decoupe *Decoupe
			m.Couches, decoupe, m.Zones = couchesStyle(ti, rAbs, styleAbs, styleSize, styles, params)
			if m.Decoupe == nil {
				m.Decoupe = decoupe
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d): coated hard-surface materials (`mwsy -> mwpl -> mwsw`)
		// resolve their 7-zone swatch colors, gradients, roughness, metallic, scratch and grime so
		// `glb_surface.go` bakes real coating colors instead of neutral grays.
		if m.Surface != nil && styleAbs >= 0 && styles != nil {
			var sp ParametresShader
			if shaders != nil {
				sp = shaders(m.Shader)
			}
			m.Surface.Revetement = revetementStyle(ti, rAbs, styleAbs, styleSize, styles, params, sp, pp)
		}
		// LOCAL-CHANGE (infinite-theater-3d): coated materials whose referenced shader declares
		// `slot_k_emissive_intensity` read per-zone emissive_intensity / emissive_amount from their
		// style_info palette (mwsy -> mwpl -> mwsw). Non-emissive coated shaders (e.g. 0x4dac018a,
		// 0xa12c98fe) declare none of those parameters and get no material emission.
		if m.Emissif == nil && styleAbs >= 0 && styles != nil && shaders != nil {
			if m.Surface != nil {
				if params.masque0 == 0 {
					params.masque0 = m.Surface.MasqueA
				}
				if params.masque1 == 0 {
					params.masque1 = m.Surface.MasqueB
				}
			}
			m.Emissif = emissifStyle(ti, rAbs, styleAbs, styleSize, styles, params, shaders(m.Shader))
		}
		return m, nil
	}
	return Materiau{}, fmt.Errorf("himap: unreadable tag %s %#x", GroupeMateriau, id)
}

// blocsStyle (LOCAL-CHANGE (infinite-theater-3d)) rend le bloc style_info (FieldBlock a
// styleOffRef ; abs -1 sans lui) et les parametres de style du materiau, parmi les blocs du root
// (offs, targets : rootBlockRefs).
func blocsStyle(ti tagInfo, offs, targets []int) (styleAbs, styleSize int, params parametresStyle) {
	styleAbs = -1
	for i, o := range offs {
		switch o {
		case styleOffRef:
			if a, s := ti.blockAbs(targets[i]); a >= 0 && s >= 4 && a+s <= len(ti.tag) {
				styleAbs, styleSize = a, s
			}
		case matOffParametres:
			if targets[i] >= 0 {
				if a, s := ti.blockAbs(targets[i]); a >= 0 && a+s <= len(ti.tag) {
					params = litParametresStyle(ti.tag, a, s)
				}
			}
		}
	}
	return styleAbs, styleSize, params
}

// zonesNommees (LOCAL-CHANGE (infinite-theater-3d)) rend les zones du materiau `tag` dans le style
// nomme `nom` de son stylelist (zonesStyleInfo) ; nil quand le materiau n'a pas de style lisible
// ou que son stylelist ne porte pas ce style (il dessine alors son style par defaut, Zones).
func zonesNommees(tag []byte, styles LecteurStyles, nom uint32) *ZonesStyle {
	for _, ti := range tagCandidates(tag) {
		offs, targets, err := ti.rootBlockRefs()
		if err != nil {
			continue
		}
		rb, err := ti.rootBlockIndex()
		if err != nil {
			continue
		}
		rAbs, rSize := ti.blockAbs(rb)
		if rAbs < 0 || rAbs+rSize > len(tag) {
			continue
		}
		styleAbs, styleSize, params := blocsStyle(ti, offs, targets)
		if styleAbs < 0 {
			return nil
		}
		if zs, nomme := zonesStyleInfo(ti, rAbs, styleAbs, styleSize, styles, params, nom); nomme {
			return zs
		}
		return nil
	}
	return nil
}

// litPostprocess verse dans m le bloc postprocess `cible` du tag (melange, decoupe, couches,
// emission, surface dure) ; un bloc hors bornes ou de taille incoherente est ignore.
func litPostprocess(m *Materiau, ti tagInfo, tag []byte, cible int, shaders LecteurShaders, defauts LecteurDefauts) postprocessLu {
	if cible < 0 || cible >= ti.dataBlocks {
		return postprocessLu{}
	}
	abs, size := ti.blockAbs(cible)
	if abs < 0 || size < postprocessStride || size%postprocessStride != 0 || abs+size > len(tag) {
		return postprocessLu{}
	}
	m.Melange = ModeMelange(tag[abs+postOffMelange]) // LOCAL-CHANGE (infinite-theater-3d): one byte
	pp := ti.postprocess(cible)
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the shader's see-through parameters.
	_, m.CarteAlpha = shaders(m.Shader)[nomCarteAlpha]
	if o, ok := shaders(m.Shader)[nomTransparence]; ok && o >= 0 && o+4 <= len(pp.constantes) {
		v := lecteurConstantes(pp.constantes).f(o)
		m.Transparence = &v
	}
	m.AlphaFilm = alphaFilmParNoms(m.Shader, shaders(m.Shader), pp)       // LOCAL-CHANGE (onyx): film_alpha.go
	m.VerreCouches = verreCouchesParNoms(m.Shader, shaders(m.Shader), pp) // LOCAL-CHANGE (onyx): verre_couches.go
	m.VerreOpacite = verreOpaciteParNoms(m.Shader, shaders(m.Shader), pp) // LOCAL-CHANGE (onyx): verre_opacite.go
	if defauts != nil { // LOCAL-CHANGE (onyx): infinite-library 2070804, detail map only
		appliqueDefautsShader(pp, shaders(m.Shader), defautsDetail(defauts(m.Shader)))
	}
	m.Decoupe = decoupeDuShader(m.Shader, pp.textures, pp.constantes)
	if m.Decoupe == nil { // LOCAL-CHANGE (infinite-theater-3d)
		m.Decoupe = decoupeAtlasFeuillage(m.Shader, shaders(m.Shader), pp.textures)
	}
	m.Couches = couchesDuMateriau(m.Shader, shaders, pp)
	if m.Shader == shaderEau && shaders != nil { // LOCAL-CHANGE (onyx): eau_degrade.go, Library ff8181bf
		m.Couches = couchesEau(m.Couches, shaders(m.Shader), lecteurConstantes(pp.constantes))
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): an opaque layered material whose shader declares
	// the depth-only alpha clip by name (decoupe.go decoupeParNoms, Streets' torn posters).
	if m.Decoupe == nil && m.Melange == MelangeOpaque {
		m.Decoupe = decoupeParNoms(shaders(m.Shader), pp.constantes, m.Couches)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the generic alpha-cutout rule (decoupe.go
	// decoupeGenerique): any opaque material whose shader declares one of the four generic
	// threshold fields and one of famillesDecoupeGenerique's own texture names, on that texture's
	// bound bitmap directly (not necessarily the layer-0 color map decoupeParNoms reads above).
	if m.Decoupe == nil && m.Melange == MelangeOpaque {
		m.Decoupe = decoupeGenerique(shaders(m.Shader), pp.textures, pp.constantes)
	}
	m.Emissif = emissifDuShader(m.Shader, pp.constantes)
	if m.Emissif != nil {
		m.Emissif.Bitmap = bitmapEmissif(m.Shader, pp.textures) // LOCAL-CHANGE (infinite-theater-3d)
	} else if _, fixe := shadersEmissifs[m.Shader]; !fixe {
		m.Emissif = emissifParNoms(shaders(m.Shader), pp) // LOCAL-CHANGE (infinite-theater-3d)
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the holographic sign's opacity clamp and border mask.
		m.Emissif = bordureEnseigne(m.Shader, m.Emissif, shaders(m.Shader), pp)
	}
	if m.Emissif != nil {
		m.Emissif.Animations = animationsEmissives(m.Emissif, pp) // LOCAL-CHANGE (infinite-theater-3d)
		m.Emissif.Objets = objetsEmissifs(m.Emissif, pp)          // LOCAL-CHANGE (infinite-theater-3d)
		m.Emissif.Images = imagesEmissives(pp)                    // LOCAL-CHANGE (infinite-theater-3d)
	}
	m.Pochoir = pochoirDuShader(m.Shader, shaders(m.Shader), pp.constantes)
	m.TeinteDecal = teinteDecalDuShader(shaders(m.Shader), pp.constantes) // LOCAL-CHANGE (infinite-theater-3d, onyx)
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a masked decal's coverage mask (decal.go).
	if m.Melange.estDecal() {
		m.MasqueDecal, m.OpaciteDecal = masqueDecalDuShader(m.Shader, shaders(m.Shader), pp)
	}
	m.Surface = surfaceDureDuShader(m.Shader, pp.textures)
	// LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library e3eca56d: an energy
	// blade's own Hologram material (hologram.go); additive when the material's own blend mode is.
	m.Hologramme = hologramDuShader(shaders(m.Shader), pp, m.Melange == MelangeAdditif)
	if m.Melange.estDecal() { // LOCAL-CHANGE (infinite-theater-3d, onyx): decal.go
		m.Decal = decalDuShader(shaders(m.Shader), pp)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): eau.go. Read from the material's own constants by
	// shader ID, not through shaders(m.Shader): Live Fire's 0278b76b collides by raw GlobalID with
	// an unrelated shbc tag in pc/globals/common-rtx-new.module, which the group-blind
	// ModuleIndex.Extract reads in its place (0 declared parameters; infinite-library water-dxil.md
	// §4.2, KNOWN, not fixed here). Until a group-aware lookup is ported, nothing the shader declares
	// (its parameters, its default bitmaps) reaches this material.
	m.Eau = eauDuShader(m.Shader, pp)
	return pp
}

// CheminsMateriaux rend les modules ou chercher les materiaux d'une carte. Ils ne sont PAS
// dans les modules de geometrie (`GeometrySearchPath`, sous `pc/`) : ils vivent sous `any/`,
// dans le module jumeau de la carte et dans `any/globals` (sous-dossiers compris).
func CheminsMateriaux(deployRoot, moduleCarte string) ([]string, error) {
	var out []string
	if jumeau, ok := jumeauAny(deployRoot, moduleCarte); ok {
		out = append(out, jumeau)
	}
	err := filepath.WalkDir(filepath.Join(deployRoot, "any", "globals"), func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() && filepath.Ext(p) == ".module" {
			out = append(out, p)
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("material modules: %w", err)
	}
	return out, nil
}

// LitMateriaux resout une liste de GlobalID `mat ` dans `idx`, leurs shaders dans `idxShaders`
// (les `shdv` vivent sous `pc/globals`). Un ID absent des modules ou illisible est compte dans
// `illisibles` et laisse hors de la table (l'appelant le traite comme opaque).
func LitMateriaux(idx, idxShaders *ModuleIndex, ids []uint32) (table map[uint32]Materiau, illisibles int) {
	table = make(map[uint32]Materiau, len(ids))
	shaders := lecteurShaders(idxShaders)
	styles := lecteurStyles(idx)          // LOCAL-CHANGE (infinite-theater-3d)
	defauts := lecteurDefauts(idxShaders) // LOCAL-CHANGE (onyx): infinite-library 2070804
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the shader's material processing kind, which picks
	// the height blend of its template layers (couches_traitement.go).
	traitements := lecteurTraitements(idxShaders)
	for _, id := range ids {
		if g, _, ok := idx.Lookup(id); !ok || g != GroupeMateriau {
			illisibles++
			continue
		}
		tag, err := idx.Extract(id)
		if err != nil {
			illisibles++
			continue
		}
		m, err := LitMateriau(id, tag, shaders, styles, defauts)
		if err != nil {
			illisibles++
			continue
		}
		if m.Couches != nil {
			m.Couches.Traitement = traitements(m.Shader)
		}
		table[id] = m
	}
	return table, illisibles
}

// lecteurShaders lit chaque shader une fois.
func lecteurShaders(idx *ModuleIndex) LecteurShaders {
	lus := map[uint32]ParametresShader{}
	return func(id uint32) ParametresShader {
		if p, deja := lus[id]; deja {
			return p
		}
		var p ParametresShader
		if g, _, ok := idx.Lookup(id); ok && g == GroupeShader {
			tag, err := idx.Extract(id)
			if err == nil {
				p, err = LitParametresShader(tag)
			}
			if err != nil {
				slog.Warn("unreadable shader: materials without layers", "shader", fmt.Sprintf("%08x", id), "err", err)
			}
		}
		lus[id] = p
		return p
	}
}

// lecteurDefauts lit chaque shader une fois pour ses bitmaps par defaut (LOCAL-CHANGE, onyx,
// infinite-library 2070804 : DefautsShader, appliqueDefautsShader).
func lecteurDefauts(idx *ModuleIndex) LecteurDefauts {
	lus := map[uint32]DefautsShader{}
	return func(id uint32) DefautsShader {
		if p, deja := lus[id]; deja {
			return p
		}
		var p DefautsShader
		if g, _, ok := idx.Lookup(id); ok && g == GroupeShader {
			tag, err := idx.Extract(id)
			if err == nil {
				p, err = LitDefautsShader(tag)
			}
			if err != nil {
				slog.Warn("unreadable shader: no default bitmaps", "shader", fmt.Sprintf("%08x", id), "err", err)
			}
		}
		lus[id] = p
		return p
	}
}