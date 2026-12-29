// Package himap — textures_monde.go : les textures que le maillage monde emporte.
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"time"
)

// coteSurface : une arme du rejeu tient quelques dizaines de pixels a l'ecran, et une quinzaine
// de materiaux par arme, dizaines d'armes par match, tiennent en memoire graphique a 256. C'est
// la cote standard des surfaces dures ; le choix high en porte une double (TextureCaps.Surface).
const coteSurface = 256

// TextureCaps (LOCAL-CHANGE (infinite-theater-3d)) : les cotes de lecture des textures d'une
// carte, choisies par build. Standard est l'ancien jeu de constantes (masques de decoupe et
// couches a 512, masques macro et echantillons a 256) : un build standard est byte-a-byte celui
// d'avant. High double ces cotes pour des textures plus nettes ; son fichier est separate,
// built a la premiere demande. Un masque de decoupe garde les trous d'une tole perforee nets a
// 512 ; les textures de couche, peu nombreuses et repetees sur toute une surface, aussi. Les
// masques macro sont un par materiau (plusieurs centaines par carte) et etales sans repetition :
// 256 suffit a placer les couches et tient l'export a quelques dizaines de megaoctets. Les
// echantillons sont ceux qu'un style Forge dessine, plusieurs centaines par carte Forge,
// repetes sur la surface : 256 tient l'export a moins de deux fois la carte.
type TextureCaps struct {
	Masque      int // masques de decoupe
	Couche      int // textures de couche (couche, normale, controle, emission)
	MasqueMacro int // masques macro, masques de style, controles ASG
	Echantillon int // echantillons des styles Forge
	// Surface (LOCAL-CHANGE (infinite-theater-3d)): the hard-surface side of the quality choice
	// (0: the build reads coteSurface, the pre-change output).
	Surface int
}

// CapsStandard (LOCAL-CHANGE (infinite-theater-3d)) : l'ancien jeu de cotes, non change.
var CapsStandard = TextureCaps{Masque: 512, Couche: 512, MasqueMacro: 256, Echantillon: 256, Surface: coteSurface}

// CapsHigh (LOCAL-CHANGE (infinite-theater-3d)) : les memes textures a double cote. The game's own
// sizes were measured and ruled out (Jordan, 2026-11-25): on Recharge, 305 of 899 textures are
// larger than these caps (2048 layer textures), and reading them all at their own size took the
// map file from 456 MB to 1.38 GB and BC7 texture memory from about 0.52 GB to 2.2 GB; a Streets
// build at the game's sizes passed 22 GB of RAM while writing.
var CapsHigh = TextureCaps{Masque: 1024, Couche: 1024, MasqueMacro: 512, Echantillon: 512, Surface: 2 * coteSurface}

// textureCapsOf rend les cotes d'un build : le choix des options, ou les cotes standard quand
// les options n'en donnent aucune (le defaut garde la sortie d'avant).
func textureCapsOf(c TextureCaps) TextureCaps {
	if c == (TextureCaps{}) {
		return CapsStandard
	}
	return c
}

// coteSurfaceDure (LOCAL-CHANGE (infinite-theater-3d)) : la cote de lecture des surfaces dures
// : la surfaceCote posee par l'arsenal (un build d'armes ou de rig), sinon la cote Surface du
// choix de qualite du build (256 standard, 512 high), et coteSurface quand le choix n'en porte
// aucune (un build de carte sans options, la sortie d'avant).
func (m *MaillageMonde) coteSurfaceDure() int {
	if m.surfaceCote > 0 {
		return m.surfaceCote
	}
	if c := m.capsFor().Surface; c > 0 {
		return c
	}
	return coteSurface
}

// resoutTextures decode les masques de decoupe, les textures de couche et celles des surfaces dures
// (rangees avec les couches) des materiaux lus, dans
// l'index de la collecte (GeometrySearchPathMonde : modules de geometrie et objets Forge).
// Une texture illisible est comptee et journalisee : un masque absent laisse son materiau
// plein (aucun mur ne disparait), une couche absente n'est pas dessinee.
func (m *MaillageMonde) resoutTextures(ctx context.Context, idx *ModuleIndex) {
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a map build's (caps set) texture read time on its
	// own log line, the part of the geometry stage a texture cache keyed by tag would save.
	if m.textureCaps != (TextureCaps{}) {
		debut := time.Now()
		defer func() {
			// The layer maps whose game blocks were kept (blocs_bc.go), those of them stored as BC1
			// and their blocks re-encoded (bc1_bc7.go).
			blocs, deBC1, reencodes := 0, 0, 0
			for _, t := range m.TexturesCouches {
				if t.Blocs != nil {
					blocs++
					if t.Blocs.DeBC1() {
						deBC1++
						reencodes += t.Blocs.Reencodes
					}
				}
			}
			slog.InfoContext(ctx, "textures read", "materials", len(m.Materiaux), "masks", len(m.Masques),
				"layerTextures", len(m.TexturesCouches), "bcBlocks", blocs, "bcFromBC1", deBC1, "bc1BlocksReencoded", reencodes,
				"ms", time.Since(debut).Milliseconds())
		}()
	}
	caps := m.capsFor()
	m.surfacesPeintes = m.SurfacesBrutes // LOCAL-CHANGE (infinite-theater-3d): surface_images.go
	m.Masques = map[uint32]Texture{}
	m.TexturesCouches = map[uint32]Texture{}
	m.ImagesEmissives = map[uint32]int{} // LOCAL-CHANGE (infinite-theater-3d)
	// LOCAL-CHANGE (infinite-theater-3d, onyx): on a High build, the layer textures stretched thin
	// over large surfaces are read at their native size (textures_natives.go).
	var natives map[uint32]bool
	if caps == CapsHigh {
		var ajout int64
		natives, ajout = m.texturesNatives(func(id uint32) (int, int, bool) { return tailleBitmap(idx, id) }, caps.Couche)
		if len(natives) > 0 {
			// The GPU estimate: one byte per texel (BC7/BC5 after transcoding), mips x 4/3.
			slog.InfoContext(ctx, "layer textures kept at native size", "count", len(natives),
				"texelsPerMeter", fmt.Sprintf("[%g, %g)", NatifTexelsMin, NatifTexelsMax),
				"addedGPUMiB", fmt.Sprintf("%.1f", float64(ajout)*4/3/(1<<20)))
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d): the bitmaps are asked for here and read at the end, side by
	// side (lectures_textures.go).
	lectures := lecturesTextures{}
	charge := func(table map[uint32]Texture, illisibles *int, id uint32, cote int, role string) {
		if _, deja := table[id]; deja || id == 0 {
			return
		}
		if natives[id] {
			cote = coteNative
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a KTX2 map build keeps the game's blocks of its
		// layer color and normal maps (blocs_bc.go); the writer decides per use.
		blocs := m.passeBC && (role == "couche" || role == "normale" || role == "controle" || role == "controle uv2" || role == "detail" ||
			role == "couche de palette" || role == "normale de palette")
		lectures.demande(lectureTexture{table: table, illisibles: illisibles, id: id, cote: cote, blocs: blocs, role: role})
	}
	for _, mat := range m.materiauxTries() {
		lectures.suivant()
		if z := mat.Zones; z != nil && m.stylesForge != nil {
			// LOCAL-CHANGE (infinite-theater-3d): what a Forge style may light on the material.
			for _, id := range []uint32{z.params.asg, z.params.masque0, z.params.masque1} {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.MasqueMacro, "masque de style")
			}
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, z.params.normale, caps.Couche, "normale")
		}
		if mat.Decoupe != nil {
			charge(m.Masques, &m.MasquesIllisibles, mat.Decoupe.Bitmap, caps.Masque, "decoupe")
		}
		// LOCAL-CHANGE (infinite-theater-3d): a library build that stores its painted surfaces' images
		// reads none of them as pixels here (surface_images.go: SurfaceImages, texturesSurface).
		if mat.Surface != nil && m.surfaceImages == nil {
			for _, id := range mat.Surface.bitmaps() {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, m.coteSurfaceDure(), "surface dure")
			}
			if !m.SurfacesBrutes && !m.SurfacesBrutesDe[mat.ID] {
				for _, id := range mat.Surface.bitmapsDegrades() {
					charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.Echantillon, "degrade surface dure")
				}
			}
		}
		if h := mat.Hologramme; h != nil {
			// LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library e3eca56d: the
			// blade's own textures, at the layer size (the viewer samples them per pixel, like a
			// layer's own maps).
			for _, id := range h.bitmaps() {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.Couche, "hologram")
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the glass's control and streaks maps
		// (verre_opacite.go VerreSurface), at the layer size.
		for _, id := range mat.VerreOpacite.bitmaps() {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.Couche, "glass")
		}
		if w := mat.Eau; w != nil {
			// LOCAL-CHANGE (infinite-theater-3d, onyx): a water material's own textures (eau.go), at the
			// layer size.
			for _, id := range w.bitmaps() {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.Couche, "water")
			}
		}
		if mat.Emissif != nil && mat.Emissif.Images != nil && mat.Emissif.Bitmap != 0 && m.ImagesEmissives[mat.Emissif.Bitmap] == 0 {
			// LOCAL-CHANGE (infinite-theater-3d): a light picking one image of its bitmap (an ammo
			// counter's digit) carries all of them, in a strip; it replaces a single image read before.
			if t, n, err := LitBitmapImages(idx, mat.Emissif.Bitmap, coteImagesEmissives); err == nil {
				m.TexturesCouches[mat.Emissif.Bitmap] = t
				m.ImagesEmissives[mat.Emissif.Bitmap] = n
			}
		}
		if mat.Emissif != nil {
			// LOCAL-CHANGE (infinite-theater-3d): the texture that masks the material's light, and
			// (onyx) every other texture the light samples: a holographic sign's border mask, a
			// screen's scanline and control map (Emissif.bitmaps). The export (glb.go) drops a
			// texture this table lacks.
			for _, id := range mat.Emissif.bitmaps() {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.Couche, "emission")
			}
		}
		if a := mat.AlphaFilm; a != nil {
			// LOCAL-CHANGE (infinite-theater-3d, onyx): a film's alpha map, for its coverage (film_alpha.go).
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, a.Carte, caps.Couche, "alpha map")
		}
		if a := mat.VerreCouches; a != nil {
			// LOCAL-CHANGE (infinite-theater-3d, onyx): the layered glass's alpha map, for its coverage (verre_couches.go).
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, a.Carte, caps.Couche, "alpha map")
		}
		if mat.decalImprime() {
			// LOCAL-CHANGE (infinite-theater-3d, onyx): the decal sheet and its normal map (decal.go).
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, mat.Decal.Feuille, caps.Couche, "decal sheet")
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, mat.Decal.Normale, caps.Couche, "decal normal")
		}
		if mat.decalCouches() && mat.MasqueDecal != 0 {
			// LOCAL-CHANGE (infinite-theater-3d, onyx): a layered decal's coverage mask (decal.go).
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, mat.MasqueDecal, caps.Couche, "decal mask")
		}
		if mat.Couches == nil {
			continue
		}
		charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, mat.Couches.Masque, caps.MasqueMacro, "masque macro")
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the base layer's coh height texture (the level
		// shaders without a layer1_heightscale), read at the macro size like the macro mask.
		if h := mat.Couches.HauteurNiveau; h != nil {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, h.Texture, caps.MasqueMacro, "coh")
		}
		// LOCAL-CHANGE (infinite-theater-3d): a Forge style material's masks and ASG are one per
		// object, spread without repeating, like macro masks; read before the layers that share
		// the ASG as their control map, so both read it at the same size.
		for _, k := range mat.Couches.Couches {
			if k.ControleASG {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Controle, caps.MasqueMacro, "asg")
			}
		}
		if s := mat.Couches.Style; s != nil {
			for _, id := range []uint32{s.Masque0, s.Masque1, s.ASG} {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.MasqueMacro, "masque de style")
			}
		}
		for _, k := range mat.Couches.Couches {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Bitmap, caps.Couche, "couche")
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Normale, caps.Couche, "normale")
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Controle, caps.Couche, "controle")
			// LOCAL-CHANGE (infinite-theater-3d, onyx): the base layer's second control map
			// (Couche.ControleUV2), a control map at the layer size.
			if u := k.ControleUV2; u != nil {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, u.Bitmap, caps.Couche, "controle uv2")
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a Forge style material's own normal map, added
		// once over the layers' normal chain (Couches.NormaleBase), at the layer size as before.
		charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, mat.Couches.NormaleBase, caps.Couche, "normale")
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a Forge foliage bush's world tint map (a small
		// color map, at the macro mask size), couches_translucidite.go TeinteMonde.
		if tr := mat.Couches.Translucidite; tr != nil && tr.Teinte != nil {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, tr.Teinte.Carte, caps.MasqueMacro, "foliage tint map")
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the detail block's one packed map (ef1eda7).
		if d := mat.Couches.Detail; d != nil {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, d.Bitmap, caps.Couche, "detail")
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the wetness mask (a macro-like map, at its size)
		// and the puddle ripple normal (repeated, at the layer size), couches_mouillure.go.
		if w := mat.Couches.Mouillure; w != nil {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, w.Masque, caps.MasqueMacro, "wetness mask")
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, w.Normale, caps.Couche, "puddle normal")
			if w.EchelleHauteur != 0 {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, w.Rohg, caps.Couche, "wetness height")
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the macro control map (couches_macrocontrole.go),
		// a control map at the layer size.
		if mc := mat.Couches.MacroControle; mc != nil {
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, mc.Bitmap, caps.Couche, "macro control")
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d): the layered materials in their palette's style draw their
	// zones as the material's own layers (PosesVariante.zonesPalette): their masks and swatches.
	lectures.passeSuivante()
	if m.Poses != nil {
		cles := slices.SortedFunc(maps.Keys(m.Poses.zonesPalette), func(a, b cleZonesPalette) int {
			return cmp.Or(cmp.Compare(a.source, b.source), cmp.Compare(a.style, b.style))
		})
		for _, cle := range cles {
			lectures.suivant()
			zs := m.Poses.zonesPalette[cle]
			for _, id := range []uint32{zs.params.asg, zs.params.masque0, zs.params.masque1} {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, id, caps.MasqueMacro, "masque de style")
			}
			charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, zs.params.normale, caps.Couche, "normale")
			ks := []*Couche{zs.salete}
			for _, zn := range zs.zones {
				ks = append(ks, zn.k)
			}
			for _, k := range ks {
				if k != nil {
					charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Bitmap, caps.Couche, "couche de palette")
					charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Normale, caps.Couche, "normale de palette")
				}
			}
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d): the swatches only a Forge style draws (the material's
	// other zones, the objects' own styles), after the layers above so a swatch those also draw
	// keeps their size.
	if m.stylesForge != nil {
		lectures.passeSuivante()
		echantillons := func(k *Couche) {
			if k != nil {
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Bitmap, caps.Echantillon, "style forge")
				charge(m.TexturesCouches, &m.TexturesCouchesIllisibles, k.Normale, caps.Echantillon, "style forge normale")
			}
		}
		for _, mat := range m.materiauxTries() {
			if mat.Zones != nil {
				for _, zn := range mat.Zones.zones {
					echantillons(zn.k)
				}
				echantillons(mat.Zones.salete)
			}
		}
		for _, id := range slices.Sorted(maps.Keys(m.stylesForge)) {
			s := m.stylesForge[id]
			for _, k := range append(s.Zones[:], s.Salete) {
				echantillons(k)
			}
		}
	}
	lectures.lit(ctx, idx)
	m.calculeCouverturesFilms() // LOCAL-CHANGE (infinite-theater-3d, onyx): film_alpha.go, every map
}
