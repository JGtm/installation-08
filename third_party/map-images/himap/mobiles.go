// Package himap — mobiles.go (LOCAL-CHANGE (infinite-theater-3d): infinite-library 48a4c9b): the
// scenario placements that move in the game on a loop nothing in the files describes yet, posed
// apart from the structure with the motion MEASURED FROM FOOTAGE.
//
// Recharge's four pillars (mach d1da6809, sgh_blueprint) rise and sink on a 215 s cycle. Their
// `mach` tag carries no animation graph, and the device and script data that would drive them are
// unread (docs/SOLVED.md, "Recharge's moving pillars"). The cycle below is measured from a
// recording made in Forge on 2026-11-23 (2 fps motion track, static camera), so it is labelled
// "footage" wherever it is published:
//
//   - period 215 s (the opening frame recurs at 3:35), two mirrored halves of 107.5 s;
//   - each move 5.0 s (motion seen over 5.0 to 5.5 s at 2 fps), eased in and out;
//   - the pillars move in diagonal pairs: A = (16.48, -11.66) + (13.23, -8.62),
//     B = (16.48, -8.62) + (13.23, -11.67); in each pair the x 16.48 pillar leads by 2 s;
//   - half 1: A rises at 0 s and 2 s, B sinks at 9 s and 11 s; half 2 (at 107.5 s): B rises,
//     A sinks, at the same offsets;
//   - travel 0.59 units: the raised pillar is the placed pose (1.28 units above the floor at
//     z 2.21), and a pillar sinks by 46% of its raised height in both front pillars.
//
// Which footage pillar is which placement comes from the camera's heading: the central walkway
// (mach 7adcd834, 7.3 units long along y at x 14.85) runs away from the camera and the two floor
// pads at y -7.2 and -7.6 sit at the bottom of the frame, so the camera looked down -y.
//
// Clip time 0 is the start of a half where pair A rises. The phase, the clip time at a match's
// start (its clock at 12:00), is 73 s, fitted to one match film (1ed01f55, 2026-11-23) from the
// replay's track and the matching game recording (infinite-library 4bbe8f2, docs/SOLVED.md):
// clip = film + 60.5 s (within about 1 s). Whether the loop starts with the match or with
// something before it (map load, the pregame) is not known: one film fixes the offset, not its
// anchor. LOCAL-CHANGE (infinite-theater-3d): infinite-library 4bbe8f2.
package himap

import (
	"fmt"
	"math"
)

// ecritMobiles ecrit chaque mobile de m avec `ecrit` (un noeud par mobile, nomme Mobile.Nom) et
// pose son mouvement dans les extras du noeud ecrit ; un mobile sans triangle dessine n'en ecrit
// aucun.
func ecritMobiles(doc *gltfDoc, m *MaillageMonde, ecrit func(nom string, g *GroupeMaillage)) {
	for i := range m.Mobiles {
		mb := &m.Mobiles[i]
		avant := len(doc.Nodes)
		ecrit(mb.Nom, &mb.Groupe)
		if len(doc.Nodes) == avant {
			continue
		}
		n := &doc.Nodes[len(doc.Nodes)-1]
		if n.Extras == nil {
			n.Extras = map[string]any{}
		}
		if mb.Tour != nil { // LOCAL-CHANGE (onyx): tournants.go
			n.Extras[CleMouvementGLB] = extrasTour(mb)
		} else {
			n.Extras[CleMouvementGLB] = extrasMouvement(mb)
		}
	}
}

// poseMobile pose le modele d'un placement mobile dans son propre groupe ; ses sections hors de
// la passe visible vont aux ombres, immobiles comme avant.
func (m *MaillageMonde) poseMobile(mp *modelePose, p PlacementScenario, mv Boucle) {
	in := p.Instance()
	in.Materiaux = mp.materiaux
	mb := Mobile{Nom: fmt.Sprintf("mobile:%08x@%d", p.Tag, len(m.Mobiles)), Tag: p.Tag, Position: p.Position, Boucle: mv}
	for _, k := range mp.maillages {
		lis := mp.asset.Mesh
		if m.avecNormales { // LOCAL-CHANGE (infinite-theater-3d): geometry_normales.go
			lis = mp.asset.MeshAvecNormales
		}
		mesh := lis(k)
		if mesh == nil {
			continue
		}
		if horsPasseVisible(mp.asset, k) {
			m.Ombre.ajoute(mesh, in, 0)
			continue
		}
		mb.Groupe.ajoute(mesh, in, 0)
	}
	m.Mobiles = append(m.Mobiles, mb)
}

// CleMouvementGLB : la cle des extras du noeud d'un placement mobile (Mobile), son mouvement.
const CleMouvementGLB = "levelupMotion"

// Mobile : un placement du scenario pose a part de la structure, avec son mouvement.
type Mobile struct {
	// Nom : le nom de son noeud glTF, "mobile:<tag>@<rang>".
	Nom string
	// Tag : le tag d'objet du placement ; Position : sa position (unites de jeu).
	Tag      uint32
	Position [3]float64
	// Groupe : son maillage, en repere monde comme la structure.
	Groupe GroupeMaillage
	// Boucle : son deplacement dans le temps.
	Boucle Boucle
	// Tour (LOCAL-CHANGE (onyx), tournants.go) : sa rotation dans le temps, a la place de Boucle ;
	// nil pour un mobile qui se deplace.
	Tour *Tour
}

// Boucle : une translation en boucle, en cles echantillonnees.
type Boucle struct {
	// Periode : la duree de la boucle (s).
	Periode float64
	// Temps : les instants des cles (s), de 0 a Periode ; Decalages : le decalage vertical de
	// chaque cle (unites de jeu, z du jeu, y glTF), ajoute a la pose du noeud.
	Temps, Decalages []float64
	// Phase : l'instant de la boucle (s) au debut d'un match (horloge a 12:00) : la boucle en est
	// a (ecoule + Phase) mod Periode.
	Phase float64
	// Source : "footage", mesure sur une video ; Groupe : la paire qui bouge ensemble.
	Source, Groupe string
}

// deplacement : un mouvement mesure, de `de` a `a` (decalages), qui commence a `debut` (s).
type deplacement struct {
	debut, de, a float64
}

// mobileMesure : un placement mobile mesure, son point et ses deplacements dans la boucle.
type mobileMesure struct {
	tag    uint32
	pos    [2]float64
	groupe string
	depart float64 // decalage a t=0
	moves  []deplacement
}

const (
	periodePiliersRecharge   = 215.0
	demiPeriodePiliers       = periodePiliersRecharge / 2
	dureeMouvementPiliers    = 5.0
	coursePiliersRecharge    = 0.59
	echantillonPiliers       = 0.5 // pas des cles dans un mouvement (s)
	// phasePiliersRecharge : l'instant de la boucle au debut du match (horloge a 12:00), cale sur
	// le film 1ed01f55 (voir l'en-tete).
	phasePiliersRecharge     = 73.0
	tolerancePositionMobiles = 0.02
)

// mobilesMesures : les placements que posePlacements pose a part, et leurs mouvements mesures.
var mobilesMesures = []mobileMesure{
	pilier([2]float64{16.48, -11.66}, "A", 0),
	pilier([2]float64{13.23, -8.62}, "A", piliersSuiveur),
	pilier([2]float64{16.48, -8.62}, "B", 0),
	pilier([2]float64{13.23, -11.67}, "B", piliersSuiveur),
}

const (
	// piliersSuiveur : le retard du second pilier d'une paire sur le premier (s).
	piliersSuiveur = 2.0
	// piliersRelais : le retard de la paire qui descend sur celle qui monte, dans une moitie (s).
	piliersRelais = 9.0
)

// pilier rend un pilier de Recharge (mach d1da6809) au point pos, de la paire `paire` ("A" monte
// dans la premiere moitie de la boucle, "B" y descend), en retard de `retard` s dans sa paire.
func pilier(pos [2]float64, paire string, retard float64) mobileMesure {
	bas := -coursePiliersRecharge
	if paire == "A" {
		return mobileMesure{tag: 0xd1da6809, pos: pos, groupe: paire, depart: bas, moves: []deplacement{
			{retard, bas, 0}, {demiPeriodePiliers + piliersRelais + retard, 0, bas}}}
	}
	return mobileMesure{tag: 0xd1da6809, pos: pos, groupe: paire, depart: 0, moves: []deplacement{
		{piliersRelais + retard, 0, bas}, {demiPeriodePiliers + retard, bas, 0}}}
}

// mobileDe rend le mouvement mesure du placement (tag, position), faux s'il n'en a aucun.
func mobileDe(tag uint32, pos [3]float64) (Boucle, bool) {
	for _, m := range mobilesMesures {
		if m.tag == tag && math.Abs(pos[0]-m.pos[0]) < tolerancePositionMobiles &&
			math.Abs(pos[1]-m.pos[1]) < tolerancePositionMobiles {
			return m.mouvement(), true
		}
	}
	return Boucle{}, false
}

// mouvement echantillonne la boucle : une cle a 0, des cles tous les echantillonPiliers pendant
// chaque deplacement (adouci en entree et en sortie), une cle a la periode.
func (m mobileMesure) mouvement() Boucle {
	out := Boucle{Periode: periodePiliersRecharge, Phase: phasePiliersRecharge, Source: "footage", Groupe: m.groupe}
	cle := func(t, v float64) {
		if n := len(out.Temps); n > 0 && t <= out.Temps[n-1] {
			return
		}
		out.Temps = append(out.Temps, t)
		out.Decalages = append(out.Decalages, math.Round(v*1e4)/1e4)
	}
	cle(0, m.depart)
	pas := int(math.Round(dureeMouvementPiliers / echantillonPiliers))
	for _, d := range m.moves {
		for k := 0; k <= pas; k++ {
			u := float64(k) / float64(pas)
			cle(d.debut+u*dureeMouvementPiliers, d.de+(d.a-d.de)*adoucit(u))
		}
	}
	cle(out.Periode, m.depart)
	return out
}

// adoucit : entree et sortie douces (smoothstep), 0 a 0 et 1 a 1.
func adoucit(u float64) float64 {
	return u * u * (3 - 2*u)
}

// extrasMouvement : le mouvement d'un mobile tel que le GLB le publie (extras de son noeud).
func extrasMouvement(mb *Mobile) map[string]any {
	mv := mb.Boucle
	return map[string]any{
		"source": mv.Source, "period": mv.Periode, "group": mv.Groupe,
		// phase: the clip time at the match start (clock 12:00); clip = (elapsed + phase) mod period.
		"phase": mv.Phase, "phaseAt": "matchStart",
		"tag": fmt.Sprintf("%08x", mb.Tag), "position": mb.Position,
		// path: the glTF axis the offsets move along; they add to the node's own translation
		// (a pack's quantization transform), never replace it.
		"path": "translation.y", "additive": true,
		"times": mv.Temps, "offsets": mv.Decalages,
	}
}
