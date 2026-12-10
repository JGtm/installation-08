// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — tournants.go (LOCAL-CHANGE (onyx)): the scenario machines whose own animation
// turns parts of them on a loop, posed apart from the structure as rotating mobiles.
//
// Recharge's Whirlpool Dam turbine (mach 7784cd68, above the pool) has no machine function and no
// object script: its `Rani` set (5da97103) has one state, "rotation", whose one variant plays clip 0
// of jmad 445e6e32 on a loop (infinite-library recharge-turbine.md, edea6e7a). The clip turns two
// fan bones about their parent's up axis, b_fan_01 by 24 deg and b_fan_02 by 12 deg per frame at
// 30 fps, and moves nothing else. The bake would freeze the fans into the structure; here each
// turning bone's triangles (by their vertices' skin influences) go to their own mobile node, its
// motion the clip's own keys: a pivot (the bone's origin), an axis, and the unwrapped angle at
// each frame (`Tour`). The playback rate is the clip's (INFERRED 1x: no rate field, script or
// machine function was found).
//
// A device with no `Rani` (Recharge's bottom-mid rotor, mach 7adcd834) plays its "device_position"
// clip from its model's own graph or a graph it inherits (grapheDuModeleAvecClip).
//
// Only a clip that turns bones about a fixed axis is read; a clip that moves or scales a bone, or
// turns a bone under another turning bone, leaves the machine baked (logged).
package himap

import (
	"context"
	"fmt"
	"log/slog"
	"math"
)

// machinesTournantes: the machines posed as rotating mobiles, and the name (StringID) of the clip
// their `Rani` state plays, or of the device clip their model's own graph holds.
var machinesTournantes = map[uint32]uint32{
	// Recharge's turbine: Rani 5da97103 state "rotation" (41e1307d) -> jmad 445e6e32 clip 0.
	0x7784cd68: 0xd54739a9,
	// Recharge's bottom-mid turbine, the rotor behind the window frame at (14.85, -5.40, 0.60):
	// no Rani; its hlmt 8c6a4031 names jmad 27f4e4b4 (no clip of its own, one mode entry
	// any:any:any:any:position -> graph 0 animation 0), whose parent jmad 8dcd2073 holds
	// "device_position" (00a16819): 1350 frames at 30 fps, 45 s, three sibling bones turning about
	// the rotor's axis (Halo y), 26 turns each (one of them the other way), so the loop is
	// seamless. The device's cooked position speed (mach +0x6dc, "position transition time" in
	// Z-15) is 0.0222 positions/s: position 0 to 1 in 45 s, the clip's own length, so the clip
	// plays at 1x (208 deg/s). LOCAL-CHANGE (infinite-theater-3d).
	0x7adcd834: 0x00a16819,
}

// Tour : une rotation en boucle, en cles echantillonnees, autour d'un axe fixe.
type Tour struct {
	// Pivot et Axe : un point de l'axe et sa direction unitaire, monde Halo.
	Pivot, Axe [3]float64
	// Periode : la duree de la boucle (s) ; Temps : les instants des cles, de 0 a Periode ;
	// Angles : l'angle (radians, deroule) a chaque cle, autour de Axe, main droite.
	Periode       float64
	Temps, Angles []float64
	// Os : le nom du noeud que la piste tourne ; Graphe et Clip : d'ou vient la piste.
	Os           string
	Graphe, Clip uint32
}

// partieTournante : un noeud que le clip tourne, en repere modele.
type partieTournante struct {
	noeud         int
	nom           string
	pivot, axe    [3]float64
	periode       float64
	temps, angles []float64
}

// modeleTournant : ce que les placements d'une machine tournante partagent.
type modeleTournant struct {
	graphe, clip uint32
	parties      []partieTournante
	// partieDuNoeud : pour chaque noeud du squelette, la partie qui l'emporte (lui-meme ou son
	// ancetre tournant le plus proche), -1 pour un noeud immobile.
	partieDuNoeud []int
	// influences : celles de chaque section dessinee, dans l'ordre des sommets de Mesh(k).
	influences map[int][]Influences
}

// tournantDe rend le modele tournant de la machine `mach`, nil quand elle n'en est pas une ou
// qu'une piece manque (elle reste alors cuite, et la raison est journalisee).
func tournantDe(ctx context.Context, idx *ModuleIndex, mach uint32, machTag []byte, a *RuntimeGeoAsset, maillages []int) *modeleTournant {
	clip, ok := machinesTournantes[mach]
	if !ok {
		return nil
	}
	mt, err := litTournant(idx, clip, machTag, a, maillages)
	if err != nil {
		slog.WarnContext(ctx, "turning machine left baked", "mach", fmt.Sprintf("%08x", mach), "err", err)
		return nil
	}
	for _, p := range mt.parties {
		slog.InfoContext(ctx, "turning machine", "mach", fmt.Sprintf("%08x", mach), "bone", p.nom,
			"degPerSecond", math.Round((p.angles[len(p.angles)-1]-p.angles[0])/p.periode*180/math.Pi*1000)/1000)
	}
	return mt
}

// litTournant lit le squelette, le clip `clipNom` du graphe que les `Rani` de la machine nomment,
// les noeuds qu'il tourne et les influences des sections.
func litTournant(idx *ModuleIndex, clipNom uint32, machTag []byte, a *RuntimeGeoAsset, maillages []int) (*modeleTournant, error) {
	noeuds, err := ModeNodes(a.info.tag)
	if err != nil {
		return nil, err
	}
	g, err := grapheDuDispositif(idx, machTag, noeuds)
	if err != nil || rangDuClip(g, clipNom) < 0 {
		// A device with no Rani: the clip is in its model's own graph or one it inherits.
		if gm, errModele := grapheDuModeleAvecClip(idx, machTag, noeuds, clipNom); errModele == nil {
			g, err = gm, nil
		} else if err == nil {
			err = errModele
		} else {
			err = fmt.Errorf("%w; %w", err, errModele)
		}
	}
	if err != nil {
		return nil, err
	}
	rang := rangDuClip(g, clipNom)
	clip, err := g.Decode(rang)
	if err != nil {
		return nil, err
	}
	rangs, err := rangsDesNoeuds(g.Os, noeuds)
	if err != nil {
		return nil, err
	}
	c := pistesDesNoeuds(clip, rangs)
	mt := &modeleTournant{graphe: g.ID, clip: clipNom, partieDuNoeud: make([]int, len(noeuds)), influences: map[int][]Influences{}}
	cadence := float64(CadenceAnimation(clip.Animation))
	for k, p := range c.Os {
		mt.partieDuNoeud[k] = -1
		if varieV3(p.Translations, noeuds[k].Pos) || varieF(p.Echelles, noeuds[k].Scale) {
			return nil, fmt.Errorf("clip %08x moves or scales node %d (%s): only a rotation is read", clipNom, k, NomDuNoeud(noeuds[k].Name))
		}
		if !varieQ(p.Rotations, noeuds[k].Quat) {
			continue
		}
		if len(p.Rotations) < 2 {
			return nil, fmt.Errorf("clip %08x holds node %d (%s) off its rest pose", clipNom, k, NomDuNoeud(noeuds[k].Name))
		}
		axe, angles, err := anglesAutourDunAxe(noeuds[k].Quat, p.Rotations)
		if err != nil {
			return nil, fmt.Errorf("node %d (%s): %w", k, NomDuNoeud(noeuds[k].Name), err)
		}
		n := len(p.Rotations)
		temps := make([]float64, n+1)
		for i := range temps {
			temps[i] = float64(i) / cadence
		}
		// The delta is in the parent's frame (the track replaces the rest rotation, about the
		// node's own origin): the axis goes to model space through the parent's rotation.
		parent := TransformeIdentite()
		if q := noeuds[k].Parent; q >= 0 && q < len(noeuds) && q != k {
			parent = NodeModelTransform(noeuds, q)
		}
		mt.parties = append(mt.parties, partieTournante{
			noeud: k, nom: NomDuNoeud(noeuds[k].Name),
			pivot: NodeModelTransform(noeuds, k).Trans, axe: unitaire(tourneVecteur(parent.Rot, axe)),
			periode: float64(n) / cadence, temps: temps, angles: angles,
		})
	}
	if len(mt.parties) == 0 {
		return nil, fmt.Errorf("clip %08x turns no node", clipNom)
	}
	for i, p := range mt.parties {
		mt.partieDuNoeud[p.noeud] = i
	}
	// Each node rides its nearest turning ancestor; a turning node under another is not read.
	for k := range noeuds {
		propre := mt.partieDuNoeud[k]
		for j, pas := noeuds[k].Parent, 0; j >= 0 && j < len(noeuds) && pas < len(noeuds); j, pas = noeuds[j].Parent, pas+1 {
			if i := mt.partieDuNoeud[j]; i >= 0 && mt.parties[i].noeud == j {
				if propre >= 0 && mt.parties[propre].noeud == k {
					return nil, fmt.Errorf("turning node %d under turning node %d", k, j)
				}
				if propre < 0 {
					mt.partieDuNoeud[k] = i
				}
				break
			}
		}
	}
	for _, k := range maillages {
		mesh := a.Mesh(k)
		if mesh == nil {
			continue
		}
		inf, err := a.PeauDeSection(k, len(noeuds))
		if err != nil {
			return nil, err
		}
		if len(inf) != len(mesh.Vertices) {
			return nil, fmt.Errorf("section %d: %d influences for %d vertices", k, len(inf), len(mesh.Vertices))
		}
		mt.influences[k] = inf
	}
	return mt, nil
}

// rangDuClip rend le rang de l'animation `nom` du graphe `g`, -1 sans elle (ou sans graphe).
func rangDuClip(g *GrapheAnimation, nom uint32) int {
	if g == nil {
		return -1
	}
	for _, an := range g.Animations {
		if an.Nom == nom {
			return an.Rang
		}
	}
	return -1
}

// grapheDuModeleAvecClip rend le graphe qui porte le clip `nom` parmi ceux du modele de l'objet
// (chaque hlmt que le tag nomme, chaque jmad de ce hlmt, puis les graphes qu'il herite), dont les
// os couvrent le squelette. Le balayage des octets peut nommer un hlmt sans rapport (un champ de
// faible valeur, infinite-library recharge-turbine.md) : un graphe sans le clip ou sans les os du
// modele est ecarte.
func grapheDuModeleAvecClip(idx *ModuleIndex, objet []byte, noeuds []Noeud, nom uint32) (*GrapheAnimation, error) {
	var vus []uint32
	dejaVu := map[uint32]bool{}
	var essaie func(id uint32, profondeur int) *GrapheAnimation
	essaie = func(id uint32, profondeur int) *GrapheAnimation {
		if dejaVu[id] || profondeur > 8 {
			return nil
		}
		dejaVu[id] = true
		vus = append(vus, id)
		jmad, err := idx.Extract(id)
		if err != nil {
			return nil
		}
		g, err := LitGrapheAnimation(id, jmad)
		if err != nil {
			return nil
		}
		if rangDuClip(g, nom) >= 0 {
			if _, err := rangsDesNoeuds(g.Os, noeuds); err == nil {
				return g
			}
		}
		for _, p := range g.Parents {
			if trouve := essaie(p, profondeur+1); trouve != nil {
				return trouve
			}
		}
		return nil
	}
	for _, h := range refsInlineDuGroupe(objet, idx, GroupeHlmt) {
		hlmt, err := idx.Extract(h)
		if err != nil {
			continue
		}
		for _, id := range refsInlineDuGroupe(hlmt, idx, GroupeGrapheAnimation) {
			if g := essaie(id, 0); g != nil {
				return g, nil
			}
		}
	}
	return nil, fmt.Errorf("no model graph holds clip %08x over the %d nodes (graphs seen %08x)", nom, len(noeuds), vus)
}

// anglesAutourDunAxe rend l'axe (repere du parent) et l'angle deroule de chaque rotation de `rots`
// par rapport au repos `repos`, plus une cle finale qui reboucle sur la premiere (le clip boucle) ;
// une erreur quand les rotations ne tournent pas autour d'un meme axe.
func anglesAutourDunAxe(repos [4]float64, rots [][4]float64) ([3]float64, []float64, error) {
	inv := conjugue(normeQ(repos))
	deltas := make([][4]float64, len(rots))
	var axe [3]float64
	for i, q := range rots {
		deltas[i] = mulQ(normeQ(q), inv)
		if v := [3]float64{deltas[i][0], deltas[i][1], deltas[i][2]}; axe == ([3]float64{}) && longueur(v) > 1e-4 {
			axe = unitaire(v)
		}
	}
	if axe == ([3]float64{}) {
		return axe, nil, fmt.Errorf("no rotation")
	}
	brut := make([]float64, len(deltas))
	for i, d := range deltas {
		v := [3]float64{d[0], d[1], d[2]}
		s := v[0]*axe[0] + v[1]*axe[1] + v[2]*axe[2]
		hors := [3]float64{v[0] - s*axe[0], v[1] - s*axe[1], v[2] - s*axe[2]}
		if longueur(hors) > 1e-3 {
			return axe, nil, fmt.Errorf("key %d turns off the axis %v", i, axe)
		}
		brut[i] = 2 * math.Atan2(s, d[3])
	}
	angles := make([]float64, len(brut)+1)
	angles[0] = brut[0]
	for i := 1; i <= len(brut); i++ {
		angles[i] = angles[i-1] + autourDeZero(brut[i%len(brut)]-brut[i-1])
	}
	// Turning the positive way about the axis reads more simply; the motion is the same.
	if angles[len(angles)-1] < angles[0] {
		axe = [3]float64{-axe[0], -axe[1], -axe[2]}
		for i := range angles {
			angles[i] = -angles[i]
		}
	}
	for i := range angles {
		angles[i] = math.Round(angles[i]*1e6) / 1e6
	}
	return axe, angles, nil
}

// poseTournant pose une machine tournante : les triangles de chaque partie dans son mobile, le reste
// a la structure (ou aux ombres pour une section hors de la passe visible, immobile).
func (m *MaillageMonde) poseTournant(mp *modelePose, p PlacementScenario) {
	mt := mp.tournant
	in := p.Instance()
	in.Materiaux = mp.materiaux
	mobiles := make([]Mobile, len(mt.parties))
	for i, pt := range mt.parties {
		mobiles[i] = Mobile{Nom: fmt.Sprintf("mobile:%08x@%d", p.Tag, len(m.Mobiles)+i), Tag: p.Tag, Position: p.Position, Tour: tourMonde(pt, in, mt)}
	}
	cible := func(i int) *GroupeMaillage {
		if i < 0 {
			return &m.Structure
		}
		return &mobiles[i].Groupe
	}
	for _, k := range mp.maillages {
		lis := mp.asset.Mesh
		if m.avecNormales {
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
		inf := mt.influences[k]
		partieDuTriangle := make([]int, len(mesh.Triangles))
		vues := map[int]bool{}
		for t, tri := range mesh.Triangles {
			i := -1
			if tri[0] < len(inf) {
				if os := osDominant(inf[tri[0]]); os < len(mt.partieDuNoeud) {
					i = mt.partieDuNoeud[os]
				}
			}
			partieDuTriangle[t] = i
			vues[i] = true
		}
		if len(vues) == 1 {
			for i := range vues {
				cible(i).ajoute(mesh, in, 0)
			}
			continue
		}
		for i := range vues {
			cible(i).ajoute(sousMaillage(mesh, func(t int) bool { return partieDuTriangle[t] == i }), in, 0)
		}
	}
	for i := range mobiles {
		if len(mobiles[i].Groupe.Sommets) > 0 {
			m.Mobiles = append(m.Mobiles, mobiles[i])
		}
	}
}

// tourMonde pose la partie `pt` par l'instance `in` : pivot et axe en monde Halo. Une pose miroir
// retourne le sens de rotation.
func tourMonde(pt partieTournante, in Instance, mt *modeleTournant) *Tour {
	o := in.LocalToWorld([3]float64{})
	bout := in.LocalToWorld(pt.axe)
	angles := append([]float64(nil), pt.angles...)
	if in.miroir() {
		for i := range angles {
			angles[i] = -angles[i]
		}
	}
	return &Tour{
		Pivot: in.LocalToWorld(pt.pivot), Axe: unitaire([3]float64{bout[0] - o[0], bout[1] - o[1], bout[2] - o[2]}),
		Periode: pt.periode, Temps: pt.temps, Angles: angles, Os: pt.nom, Graphe: mt.graphe, Clip: mt.clip,
	}
}

// osDominant : l'os de plus grand poids d'un sommet.
func osDominant(inf Influences) int {
	best := 0
	for j := 1; j < OsParSommet; j++ {
		if inf.Poids[j] > inf.Poids[best] {
			best = j
		}
	}
	return int(inf.Os[best])
}

// sousMaillage rend les triangles de `m` que `garde` retient, avec leurs seuls sommets, leurs parts
// de materiau conservees.
func sousMaillage(m *Mesh, garde func(t int) bool) *Mesh {
	out := &Mesh{}
	nouveau := map[int]int{}
	sommet := func(v int) int {
		if n, ok := nouveau[v]; ok {
			return n
		}
		n := len(out.Vertices)
		nouveau[v] = n
		out.Vertices = append(out.Vertices, m.Vertices[v])
		for j := range m.UV {
			if m.UV[j] != nil {
				out.UV[j] = append(out.UV[j], m.UV[j][v])
			}
		}
		if m.Normales != nil {
			out.Normales = append(out.Normales, m.Normales[v])
		}
		return n
	}
	for _, p := range m.Parts {
		debut := len(out.Triangles)
		for t := p.Debut; t < p.Debut+p.Compte && t < len(m.Triangles); t++ {
			if !garde(t) {
				continue
			}
			tri := m.Triangles[t]
			out.Triangles = append(out.Triangles, [3]int{sommet(tri[0]), sommet(tri[1]), sommet(tri[2])})
		}
		if n := len(out.Triangles) - debut; n > 0 {
			out.Parts = append(out.Parts, PartMaillage{Materiau: p.Materiau, Debut: debut, Compte: n})
		}
	}
	return out
}

// extrasTour : la rotation d'un mobile telle que le GLB la publie (extras de son noeud), en axes
// glTF.
func extrasTour(mb *Mobile) map[string]any {
	t := mb.Tour
	return map[string]any{
		"source": "game", "period": t.Periode, "group": t.Os,
		"tag": fmt.Sprintf("%08x", mb.Tag), "position": mb.Position,
		"graph": fmt.Sprintf("%08x", t.Graphe), "clip": fmt.Sprintf("%08x", t.Clip),
		// path "rotation": the node turns by angles[i] (radians, unwrapped, right hand) about the
		// line through pivot along axis, both in the GLB's own frame, on top of its loaded pose.
		// The loop starts with the machine; its phase against the match is not known.
		"path":  "rotation",
		"pivot": versGLTF(t.Pivot), "axis": versGLTF(t.Axe),
		"times": t.Temps, "angles": t.Angles,
	}
}

func varieV3(vs [][3]float64, repos [3]float64) bool {
	for _, v := range vs {
		if math.Abs(v[0]-repos[0]) > 1e-4 || math.Abs(v[1]-repos[1]) > 1e-4 || math.Abs(v[2]-repos[2]) > 1e-4 {
			return true
		}
	}
	return false
}

func varieF(vs []float64, repos float64) bool {
	for _, v := range vs {
		if math.Abs(v-repos) > 1e-4 {
			return true
		}
	}
	return false
}

// varieQ dit si une rotation de `qs` differe du repos (q et -q sont la meme rotation).
func varieQ(qs [][4]float64, repos [4]float64) bool {
	r := normeQ(repos)
	for _, q := range qs {
		q = normeQ(q)
		if math.Abs(q[0]*r[0]+q[1]*r[1]+q[2]*r[2]+q[3]*r[3]) < 1-1e-6 {
			return true
		}
	}
	return false
}

func normeQ(q [4]float64) [4]float64 {
	n := math.Sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3])
	if n < 1e-9 {
		return [4]float64{0, 0, 0, 1}
	}
	return [4]float64{q[0] / n, q[1] / n, q[2] / n, q[3] / n}
}

func conjugue(q [4]float64) [4]float64 { return [4]float64{-q[0], -q[1], -q[2], q[3]} }

// mulQ : le produit a*b de deux quaternions (x, y, z, w).
func mulQ(a, b [4]float64) [4]float64 {
	return [4]float64{
		a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
		a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
		a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
		a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
	}
}

func tourneVecteur(r [9]float64, v [3]float64) [3]float64 {
	return [3]float64{
		r[0]*v[0] + r[1]*v[1] + r[2]*v[2],
		r[3]*v[0] + r[4]*v[1] + r[5]*v[2],
		r[6]*v[0] + r[7]*v[1] + r[8]*v[2],
	}
}

func longueur(v [3]float64) float64 { return math.Sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]) }

func unitaire(v [3]float64) [3]float64 {
	n := longueur(v)
	if n < 1e-12 {
		return v
	}
	return [3]float64{v[0] / n, v[1] / n, v[2] / n}
}

// autourDeZero ramene un angle dans (-pi, pi].
func autourDeZero(a float64) float64 {
	a = math.Mod(a+math.Pi, 2*math.Pi)
	if a < 0 {
		a += 2 * math.Pi
	}
	return a - math.Pi
}
