// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d, onyx): glb_plantes.go writes the instanced groups
// (plantes_instanciees.go: every mesh placed 16+ times, the plants among them) as instanced nodes,
// one per GroupePlante: its object-space mesh, an
// EXT_mesh_gpu_instancing TRANSLATION/ROTATION/SCALE per placement (glTF axes, the pose exactly:
// Instance.LocalToWorld then (x, z, -y)), and the node extras `levelupPlant` (rtgo, mesh, mirror,
// family, foliage, and per placement its `lod Overrides` starts and its sbsp identity), plus the coarser
// levels (plantes_niveaux.go) as node-less meshes: `levelMeshes` (glTF mesh index of geometry
// j >= 1) and `levelGeometry` (level k's geometry, 0 the node's own mesh, -1 nothing).
//
// Reflection probes: a material keeps the probe the merged map would have picked with the plants
// still baked in (probe_assign.go over the group's own triangles plus every plant placement's world
// triangles of that material), for the structure and decor groups and for the plants. So moving
// the plants out of the merge changes no material's probe.
package himap

import (
	"cmp"
	"maps"
	"math"
	"slices"
)

// NoeudPlantePrefixe and NoeudPlanteDecorPrefixe name the plant nodes; the decor one starts with
// "decor" as the viewer's family rule reads it.
const (
	NoeudPlantePrefixe      = "plante"
	NoeudPlanteDecorPrefixe = "decorPlante"
)

// sondesAvecPlantes returns, per family (decor or not), the probe of every material a plant group
// of that family draws, chosen over the merged group's triangles plus the plants' world triangles.
func sondesAvecPlantes(m *MaillageMonde, probes []ProbeReflexion) map[bool]map[uint32]int {
	if len(m.Plantes) == 0 || len(probes) == 0 {
		return nil
	}
	// A material of a family, and how many vertices its instanced triangles place.
	type matiere struct {
		decor bool
		id    uint32
	}
	places := map[matiere]int{}
	for i := range m.Plantes {
		p := &m.Plantes[i]
		for id, ix := range p.Maillage.Indices {
			places[matiere{p.Decor, id}] += len(ix) * len(p.poses)
		}
	}
	matieres := slices.SortedFunc(maps.Keys(places), func(a, b matiere) int { return cmp.Compare(places[b], places[a]) })
	sondes := make([]int, len(matieres))
	enParallele(len(matieres), func(k int) {
		decor, id := matieres[k].decor, matieres[k].id
		base := &m.Structure
		if decor {
			base = &m.Decor
		}
		var s drawnSum
		for _, ix := range base.Indices[id] {
			if o := int(ix) * 3; o+2 < len(base.Sommets) {
				s.add(base.Sommets[o], base.Sommets[o+1], base.Sommets[o+2])
			}
		}
		for i := range m.Plantes {
			p := &m.Plantes[i]
			if p.Decor != decor {
				continue
			}
			ix := p.Maillage.Indices[id]
			for _, pose := range p.poses {
				for _, v := range ix {
					o := int(v) * 3
					w := pose.LocalToWorld([3]float64{float64(p.Maillage.Sommets[o]), float64(p.Maillage.Sommets[o+1]), float64(p.Maillage.Sommets[o+2])})
					s.add(float32(w[0]), float32(w[1]), float32(w[2]))
				}
			}
		}
		sondes[k] = s.probe(probes)
	})
	out := map[bool]map[uint32]int{false: {}, true: {}}
	for k, mt := range matieres {
		out[mt.decor][mt.id] = sondes[k]
	}
	return out
}

// trsPlante splits a column-major glTF pose into translation, rotation (unit quaternion x, y, z,
// w) and scale, a negative scale on the third axis when the pose mirrors. Exact for a pose whose
// three axes are orthogonal (an rtgo placement's forward, left and up).
func trsPlante(m [16]float32) (t [3]float32, q [4]float32, s [3]float32) {
	var r [3][3]float64 // r[col][row]
	for c := 0; c < 3; c++ {
		v := [3]float64{float64(m[4*c]), float64(m[4*c+1]), float64(m[4*c+2])}
		l := math.Sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2])
		s[c] = float32(l)
		if l > 0 {
			r[c] = [3]float64{v[0] / l, v[1] / l, v[2] / l}
		}
	}
	det := r[0][0]*(r[1][1]*r[2][2]-r[1][2]*r[2][1]) - r[1][0]*(r[0][1]*r[2][2]-r[0][2]*r[2][1]) + r[2][0]*(r[0][1]*r[1][2]-r[0][2]*r[1][1])
	if det < 0 {
		r[2] = [3]float64{-r[2][0], -r[2][1], -r[2][2]}
		s[2] = -s[2]
	}
	// R[row][col] = r[col][row].
	m00, m11, m22 := r[0][0], r[1][1], r[2][2]
	m01, m02, m10, m12, m20, m21 := r[1][0], r[2][0], r[0][1], r[2][1], r[0][2], r[1][2]
	var x, y, z, w float64
	switch tr := m00 + m11 + m22; {
	case tr > 0:
		k := 0.5 / math.Sqrt(tr+1)
		w, x, y, z = 0.25/k, (m21-m12)*k, (m02-m20)*k, (m10-m01)*k
	case m00 > m11 && m00 > m22:
		k := 2 * math.Sqrt(1+m00-m11-m22)
		w, x, y, z = (m21-m12)/k, 0.25*k, (m01+m10)/k, (m02+m20)/k
	case m11 > m22:
		k := 2 * math.Sqrt(1+m11-m00-m22)
		w, x, y, z = (m02-m20)/k, (m01+m10)/k, 0.25*k, (m12+m21)/k
	default:
		k := 2 * math.Sqrt(1+m22-m00-m11)
		w, x, y, z = (m10-m01)/k, (m02+m20)/k, (m12+m21)/k, 0.25*k
	}
	q = [4]float32{float32(x), float32(y), float32(z), float32(w)}
	t = [3]float32{m[12], m[13], m[14]}
	return t, q, s
}

// ajoutePlantes writes one instanced node per plant group.
func ajoutePlantes(doc *gltfDoc, bin *tamponGLB, plantes []GroupePlante, sondes map[bool]map[uint32]int, rangSonde func(id uint32, probe int) int) {
	ajoute := false
	for i := range plantes {
		p := &plantes[i]
		n := len(p.Instances)
		if n == 0 || p.Maillage.Triangles() == 0 {
			continue
		}
		nom := NoeudPlantePrefixe
		if p.Decor {
			nom = NoeudPlanteDecorPrefixe
		}
		avant := len(doc.Nodes)
		s := sondes[p.Decor]
		ajouteGroupeSondes(doc, bin, nom, &p.Maillage, func(id uint32) int {
			if v, ok := s[id]; ok {
				return v
			}
			return -1
		}, rangSonde)
		if len(doc.Nodes) == avant {
			continue
		}
		translations := make([][3]float32, n)
		rotations := make([][4]float32, n)
		echelles := make([][3]float32, n)
		debuts := make([][]float32, n)
		sbsp := make([]uint32, n)
		index := make([]int, n)
		for k, in := range p.Instances {
			translations[k], rotations[k], echelles[k] = trsPlante(in.Matrice)
			debuts[k] = debutsFinis(in.Debuts)
			sbsp[k], index[k] = in.SBSP, in.SBSPIndex
		}
		// The coarser levels (plantes_niveaux.go): one node-less mesh per record set, same probe per
		// material as the finest; levelMeshes[j-1] is geometry j, levelGeometry[k] level k's.
		maillagesNiveaux := []int{}
		for j := range p.Niveaux {
			maillagesNiveaux = append(maillagesNiveaux, meshGroupeSondes(doc, bin, nom+"Niveau", &p.Niveaux[j], func(id uint32) int {
				if v, ok := s[id]; ok {
					return v
				}
				return -1
			}, rangSonde))
		}
		geoNiveau := p.GeoNiveau
		if geoNiveau == nil {
			geoNiveau = []int{}
		}
		noeud := &doc.Nodes[len(doc.Nodes)-1]
		noeud.Extensions = map[string]any{extInstancing: map[string]any{"attributes": map[string]int{
			"TRANSLATION": accesseurInstances(doc, bin, translations, "VEC3"),
			"ROTATION":    accesseurInstances(doc, bin, rotations, "VEC4"),
			"SCALE":       accesseurInstances(doc, bin, echelles, "VEC3"),
		}}}
		noeud.Extras = map[string]any{"levelupPlant": map[string]any{
			"rtgo": p.Cle.RTGO, "mesh": p.Cle.Mesh, "mirror": p.Miroir, "decor": p.Decor, "foliage": p.Feuillage,
			"starts": debuts, "sbsp": sbsp, "sbspIndex": index,
			"levelMeshes": maillagesNiveaux, "levelGeometry": geoNiveau,
		}}
		ajoute = true
	}
	if ajoute && !contient(doc.ExtUsed, extInstancing) {
		doc.ExtUsed = append(doc.ExtUsed, extInstancing)
	}
}

// debutsFinis (LOCAL-CHANGE (infinite-theater-3d)) rend les distances de debut de niveau d'une
// instance sans leur queue non finie, jamais nil. Le jeu range +Inf pour un niveau que l'instance
// n'atteint jamais, et JSON ne sait pas ecrire l'infini (la construction de Chasm et de Breaker
// echouait). Les debuts sont croissants et le lecteur s'arrete au premier debut au-dela de la
// distance : couper a la premiere valeur non finie ne change aucun choix de niveau.
func debutsFinis(debuts []float32) []float32 {
	for k, d := range debuts {
		if math.IsNaN(float64(d)) || math.IsInf(float64(d), 0) {
			return append([]float32{}, debuts[:k]...)
		}
	}
	return append([]float32{}, debuts...) // jamais nil : JSON ecrirait null au lieu d'une liste vide
}

func contient(l []string, s string) bool {
	for _, v := range l {
		if v == s {
			return true
		}
	}
	return false
}
