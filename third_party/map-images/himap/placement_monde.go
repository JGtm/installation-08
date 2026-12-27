// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d): placement_monde.go places a structure's pieces for the world
// collection (CollecteMaillageMonde) on every core the build may use. The groups come out as
// ParcourtInstances, routePlante and GroupeMaillage.ajoute build them one piece after another: the same
// vertices, triangles and instanced groups in the same order.
//
// A map places a few thousand meshes, some of them many times. The serial walk opened every asset three
// times (its category, its levels' summary, its meshes) and decoded a mesh again for each placement.
// Here an asset is opened once and a mesh decoded once, for all its placements: each is worked out by
// itself (is it scenery, does it stay inside its box, where its vertices stand in the world), and then
// the pieces join the groups in the structure's own order.
package himap

import (
	"context"
	"sync"
)

// assetsOuverts is the geometry tags (rtgo) a collection reads, each opened once. Safe for concurrent
// use, as is reading a RuntimeGeoAsset.
type assetsOuverts struct {
	ctx context.Context
	idx *ModuleIndex
	mu  sync.Mutex
	par map[uint32]*assetOuvert
}

type assetOuvert struct {
	once sync.Once
	a    *RuntimeGeoAsset
}

func nouveauxAssets(ctx context.Context, idx *ModuleIndex) *assetsOuverts {
	return &assetsOuverts{ctx: ctx, idx: idx, par: map[uint32]*assetOuvert{}}
}

// rtgo is the asset of the rtgo `id`; nil when the tag is of another group or cannot be read.
func (o *assetsOuverts) rtgo(id uint32) *RuntimeGeoAsset {
	o.mu.Lock()
	e := o.par[id]
	if e == nil {
		e = &assetOuvert{}
		o.par[id] = e
	}
	o.mu.Unlock()
	e.once.Do(func() {
		if g, _, ok := o.idx.Lookup(id); ok && g == GroupeRtgo {
			e.a = ouvreAsset(o.ctx, o.idx, id, GroupeRtgo)
		}
	})
	return e.a
}

// ouvre opens the assets that `bsp` places, side by side.
func (o *assetsOuverts) ouvre(bsp BSPInstances) {
	var ids []uint32
	vus := map[uint32]bool{}
	for _, in := range bsp.Instances {
		if id := in.RuntimeGeoID(); placeVisible(in) && !vus[id] {
			vus[id] = true
			ids = append(ids, id)
		}
	}
	enParallele(len(ids), func(i int) { o.rtgo(ids[i]) })
}

// categorie is an rtgo's asset category, for ChoisitPlantes; 0 when it cannot be read.
func (o *assetsOuverts) categorie(id uint32) uint32 {
	if a := o.rtgo(id); a != nil {
		return a.CategorieAsset()
	}
	return 0
}

// resume is a mesh's RuntimeGeoAsset.ResumeNiveauxPlante, for ChoisitPlantes.
func (o *assetsOuverts) resume(c ClePlante) (fin int, grossier bool, ok bool) {
	if a := o.rtgo(c.RTGO); a != nil {
		return a.ResumeNiveauxPlante(c.Mesh)
	}
	return 0, false, false
}

// niveaux is a mesh's RuntimeGeoAsset.NiveauxPlante, for MaillageMonde.niveauxPlante.
func (o *assetsOuverts) niveaux(c ClePlante) (geo []int, niveaux [][]*Mesh, ok bool) {
	if a := o.rtgo(c.RTGO); a != nil {
		return a.NiveauxPlante(c.Mesh)
	}
	return nil, nil, false
}

// maille decodes a mesh with its normals (nil when it cannot be read), and says whether the game leaves
// it out of the picture (horsPasseVisible).
func (o *assetsOuverts) maille(c ClePlante) (m *Mesh, horsPasse bool) {
	a := o.rtgo(c.RTGO)
	if a == nil {
		return nil, false
	}
	m = a.MeshAvecNormales(c.Mesh)
	return m, m != nil && horsPasseVisible(a, c.Mesh)
}

// lecteurMaille is assetsOuverts.maille, or a test's meshes.
type lecteurMaille func(ClePlante) (m *Mesh, horsPasse bool)

// placeVisible: a placement ParcourtInstances visits, neither deleted in editing nor a shadow volume.
func placeVisible(in Instance) bool { return !in.QuickDeleted() && !in.ProjecteurOmbre() }

// maillePosee is a mesh and its placements in a structure, by rank.
type maillePosee struct {
	cle   ClePlante
	rangs []int
}

// maillesDe gathers a structure's visible placements by mesh, the meshes in the order it first places them.
func maillesDe(bsp BSPInstances) []maillePosee {
	var out []maillePosee
	rang := map[ClePlante]int{}
	for k, in := range bsp.Instances {
		if !placeVisible(in) {
			continue
		}
		c := ClePlante{RTGO: in.RuntimeGeoID(), Mesh: in.MeshIndex}
		i, vu := rang[c]
		if !vu {
			i = len(out)
			rang[c] = i
			out = append(out, maillePosee{cle: c})
		}
		out[i].rangs = append(out[i].rangs, k)
	}
	return out
}

// piecePlacee is one placement, worked out by itself.
type piecePlacee struct {
	visible   bool // it draws something: the rest says nothing otherwise
	decor     bool
	horsPasse bool
	instance  Instance
	// groupe is the instanced group that takes the piece (clePlante); "" when it joins the merge, with its
	// own geometry and the count of its triangles left out (GroupeMaillage.ajoute).
	groupe    string
	fragment  *GroupeMaillage
	horsBoite int
}

// trianglesSeuls is the triangles a mesh's placements draw up to which one goroutine works them all out:
// about 20 ms.
const trianglesSeuls = 1 << 18

// preparePieces works out every placement of `bsp`, by rank, `plantes` its instanced meshes. avance (safe
// for concurrent use) is called for each piece that draws. A cancelled build stops early, its pieces
// incomplete.
func (m *MaillageMonde) preparePieces(ctx context.Context, bsp BSPInstances, plantes TablePlantes, lis lecteurMaille, avance func()) []piecePlacee {
	// A dark pane's stand-in materials are numbered as they are met (assombrit): in the structure's order.
	sombres := map[int]Instance{}
	for k, in := range bsp.Instances {
		if _, sombre := vitresSombresConstatees[in.RuntimeGeoID()]; sombre && placeVisible(in) {
			sombres[k] = m.assombrit(in)
		}
	}
	mailles := maillesDe(bsp)
	pieces := make([]piecePlacee, len(bsp.Instances))
	enParallele(len(mailles), func(i int) {
		if ctx.Err() != nil {
			return
		}
		mesh, horsPasse := lis(mailles[i].cle)
		if mesh == nil {
			return
		}
		rangs := mailles[i].rangs
		place := func(j int) {
			k := rangs[j]
			in := bsp.Instances[k]
			if sombre, ok := sombres[k]; ok && !horsPasse {
				in = sombre
			}
			pieces[k] = preparePiece(mesh, in, horsPasse, plantes)
			avance()
		}
		if len(rangs)*len(mesh.Triangles) > trianglesSeuls {
			enParallele(len(rangs), place)
			return
		}
		for j := range rangs {
			place(j)
		}
	})
	return pieces
}

// preparePiece works out the placement `in` of a mesh.
func preparePiece(mesh *Mesh, in Instance, horsPasse bool, plantes TablePlantes) piecePlacee {
	p := piecePlacee{visible: true, horsPasse: horsPasse, instance: in, decor: EstDecorGrossier(mesh, in, AireMaxTriangleJouable)}
	if plantes.prend(mesh, in, horsPasse) {
		p.groupe = clePlante(in, p.decor)
		return p
	}
	p.fragment = &GroupeMaillage{}
	p.horsBoite = p.fragment.ajoute(mesh, in, MargeBornageInstance)
	return p
}

// piecesFondues is the geometry that waits to join each merged group, in the order of its pieces.
type piecesFondues struct{ structure, decor, ombre []*GroupeMaillage }

// rangePieces gives the pieces of the structure `sbsp` to their groups in their order: the instanced
// placements at once, a merged piece's geometry to `fondues`. A new instanced group's geometry is read by
// `lis`.
func (m *MaillageMonde) rangePieces(b *BilanCuisson, pieces []piecePlacee, plantes TablePlantes, sbsp uint32, lis lecteurMaille, fondues *piecesFondues) {
	var nouveaux []int
	for k := range pieces {
		p := &pieces[k]
		if !p.visible {
			continue
		}
		g, attente := &m.Structure, &fondues.structure
		switch {
		case p.horsPasse:
			g, attente = &m.Ombre, &fondues.ombre
		case p.decor:
			g, attente = &m.Decor, &fondues.decor
			b.EcarteesDecor++
		default:
			b.Dessinees++
		}
		if p.groupe == "" {
			g.Instances++
			m.HorsBoite += p.horsBoite
			*attente = append(*attente, p.fragment)
			continue
		}
		feuillage := plantes.Feuillage[ClePlante{RTGO: p.instance.RuntimeGeoID(), Mesh: p.instance.MeshIndex}]
		if i, nouveau := m.placePlante(p.groupe, p.instance, p.decor, feuillage, sbsp); nouveau {
			nouveaux = append(nouveaux, i)
		}
	}
	enParallele(len(nouveaux), func(i int) {
		g := &m.Plantes[nouveaux[i]]
		mesh, _ := lis(g.Cle)
		m.geometriePlante(g, mesh, g.poses[0])
	})
}

// fond gives the merged groups the geometry that waits for them.
func (m *MaillageMonde) fond(f piecesFondues) {
	m.Structure.fusionne(f.structure)
	m.Decor.fusionne(f.decor)
	m.Ombre.fusionne(f.ombre)
}

// fusionne appends the groups `ps`, each built from empty by GroupeMaillage.ajoute, as if their meshes had
// been added to g one after another, and empties them.
func (g *GroupeMaillage) fusionne(ps []*GroupeMaillage) {
	if len(ps) == 0 {
		return
	}
	if g.Indices == nil {
		g.Indices = map[uint32][]uint32{}
	}
	// Where each part goes: its first vertex, and in the list of each of its materials its first index.
	n := len(g.Sommets) / 3
	debuts, rangs := make([]int, len(ps)), make([]map[uint32]int, len(ps))
	longueurs := map[uint32]int{}
	// The group keeps its normals while every mesh has some (ajouteNormales), and has weights once one
	// does (ajoutePoids).
	normales, poids := len(g.Normales) == 3*n, g.PoidsFeuillage != nil
	for k, p := range ps {
		debuts[k] = n
		n += len(p.Sommets) / 3
		normales = normales && len(p.Normales) == len(p.Sommets)
		poids = poids || p.PoidsFeuillage != nil
		rangs[k] = make(map[uint32]int, len(p.Indices))
		for id, ix := range p.Indices {
			l, vu := longueurs[id]
			if !vu {
				l = len(g.Indices[id])
			}
			rangs[k][id], longueurs[id] = l, l+len(ix)
		}
	}
	g.Sommets = allonge(g.Sommets, 3*n)
	for j := range g.UV {
		g.UV[j] = allonge(g.UV[j], 2*n)
	}
	if normales {
		g.Normales = allonge(g.Normales, 3*n)
	} else {
		g.Normales = nil
	}
	if poids {
		g.PoidsFeuillage = allonge(g.PoidsFeuillage, n)
	}
	for id, l := range longueurs {
		g.Indices[id] = allonge(g.Indices[id], l)
	}
	enParallele(len(ps), func(k int) {
		p, base := ps[k], debuts[k]
		copy(g.Sommets[3*base:], p.Sommets)
		for j := range g.UV {
			copy(g.UV[j][2*base:], p.UV[j])
		}
		if normales {
			copy(g.Normales[3*base:], p.Normales)
		}
		if poids {
			copy(g.PoidsFeuillage[base:], p.PoidsFeuillage)
		}
		for id, ix := range p.Indices {
			dst := g.Indices[id][rangs[k][id]:]
			for i, v := range ix {
				dst[i] = v + uint32(base)
			}
		}
		*p = GroupeMaillage{}
	})
}

// allonge is s at n elements, the new ones zero.
func allonge[T any](s []T, n int) []T {
	out := make([]T, n)
	copy(out, s)
	return out
}
