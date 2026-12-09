// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the Forge foliage per-vertex weight (LOD stream 4).
//
// The bush shader 26d9cfc7's vertex program 54ba29e6 passes the LOD's per-mesh stream at slot 4
// straight to TEXCOORD5 (no remap), and its G-buffer program eefee68a reads TEXCOORD5.w as w in the
// transmission amount translucency_white x w^TRANSLUCENCY_AO_POWER x (1 - nnrt.a) (Library
// foliage-dxil.md "Transmission"). Slot 4 holds format 5, stride 4, one record per vertex; w is the
// record's byte 3 / 255 (TestPoidsFeuillageFlux4, gamefiles: Leafy Bush C's leaf meshes 0..255,
// its bark all zero).
//
// Only the Forge variant geometry reads it (geometrieLocale), and the GLB writes it (`_POIDS`) only
// on a geometry some placement draws with a Forge foliage material that carries a transmission
// (gardePoidsFeuillage), so no other mesh grows.

import (
	"encoding/binary"
	"slices"
)

// Grammar of the foliage weight stream of a LOD.
const (
	emplacementPoidsFeuillage = 4
	formatPoidsFeuillage      = 5
	pasPoidsFeuillage         = 4
	octetPoidsFeuillage       = 3
)

// poidsFeuillage reads the foliage weights of the LOD `l` for its `nVerts` vertices; nil when the
// slot is empty, of another format, stride or count, outside the blob, or all zero.
func (a *RuntimeGeoAsset) poidsFeuillage(l lodEntry, nVerts int) []float32 {
	k := int(int16(binary.LittleEndian.Uint16(a.info.tag[l.abs+lodOffVertexBuffer+2*emplacementPoidsFeuillage:])))
	if k < 0 || k >= len(a.vertexDescs) {
		return nil
	}
	d := a.vertexDescs[k]
	if d.Usage != formatPoidsFeuillage || d.Stride != pasPoidsFeuillage || d.Count != nVerts || d.Offset < 0 || d.Offset+d.Size > len(a.blob) {
		return nil
	}
	return poidsDuTampon(a.blob[d.Offset:d.Offset+d.Size], nVerts)
}

// poidsDuTampon decodes `n` weights (byte 3 / 255 of each 4-byte record); nil when `b` is too
// short or every weight is zero.
func poidsDuTampon(b []byte, n int) []float32 {
	if len(b) < n*pasPoidsFeuillage {
		return nil
	}
	out := make([]float32, n)
	nul := true
	for i := range out {
		v := b[i*pasPoidsFeuillage+octetPoidsFeuillage]
		out[i] = float32(v) / 255
		nul = nul && v == 0
	}
	if nul {
		return nil
	}
	return out
}

// meshAvecPoids is MeshAvecNormales with the LOD's foliage weights (Mesh.PoidsFeuillage).
func (a *RuntimeGeoAsset) meshAvecPoids(meshIndex int) *Mesh {
	m := a.MeshAvecNormales(meshIndex)
	if m == nil {
		return nil
	}
	if l, ok := a.chooseLOD(meshIndex); ok {
		m.PoidsFeuillage = a.poidsFeuillage(l, len(m.Vertices))
	}
	return m
}

// ajoutePoids appends `m`'s weights to the group, whose vertices before `m` number `base`. A group
// carries weights from its first weighted mesh on: the vertices before it and every mesh without
// weights take 0 (no transmission, the bark's own value).
func (g *GroupeMaillage) ajoutePoids(m *Mesh, base int) {
	avec := len(m.PoidsFeuillage) == len(m.Vertices) && len(m.Vertices) > 0
	if !avec && g.PoidsFeuillage == nil {
		return
	}
	g.PoidsFeuillage = append(g.PoidsFeuillage, make([]float32, max(base-len(g.PoidsFeuillage), 0))...)
	if avec {
		g.PoidsFeuillage = append(g.PoidsFeuillage, m.PoidsFeuillage...)
	} else {
		g.PoidsFeuillage = append(g.PoidsFeuillage, make([]float32, len(m.Vertices))...)
	}
}

// gardePoidsFeuillage drops the weights of every geometry no placement draws with a material
// `transmet` accepts (a Forge foliage material with a transmission), and of every shadow-only
// geometry, so only those drawn geometries write `_POIDS`.
func (pv *PosesVariante) gardePoidsFeuillage(transmet func(id uint32) bool) {
	if pv == nil {
		return
	}
	utiles := make([]bool, len(pv.Geometries))
	for _, p := range pv.Poses {
		g := &pv.Geometries[p.Geometrie]
		if utiles[p.Geometrie] || g.Ombre || g.Maillage.PoidsFeuillage == nil {
			continue
		}
		for cle := range g.Maillage.Indices {
			if transmet(p.sourceDe(cle)) || transmet(pv.materiauDe(p, cle)) {
				utiles[p.Geometrie] = true
				break
			}
		}
	}
	for i := range pv.Geometries {
		if !utiles[i] {
			pv.Geometries[i].Maillage.PoidsFeuillage = nil
		}
	}
}

// transmetFeuillage: a material whose layers carry a Forge foliage transmission (exportTranslucidite
// writes `transmission` for it).
func (m *MaillageMonde) transmetFeuillage(id uint32) bool {
	mat, ok := m.Materiaux[id]
	if !ok || mat.Couches == nil {
		return false
	}
	t := mat.Couches.Translucidite
	return t != nil && t.Forge && t.Blanc != 0
}

// ajoutePoidsGLB writes a group's weights as the custom attribute `_POIDS` (float SCALAR; three.js
// names it `_poids`) when it carries one per vertex.
func ajoutePoidsGLB(doc *gltfDoc, bin *tamponGLB, g *GroupeMaillage, attrs map[string]int) {
	n := len(g.Sommets) / 3
	if n == 0 || len(g.PoidsFeuillage) != n || !slices.ContainsFunc(g.PoidsFeuillage, func(v float32) bool { return v != 0 }) {
		return
	}
	debut := bin.Len()
	_ = binary.Write(bin, binary.LittleEndian, g.PoidsFeuillage)
	doc.BufferViews = append(doc.BufferViews, gltfBufferView{ByteOffset: debut, ByteLength: bin.Len() - debut, Target: glArrayBuffer})
	attrs["_POIDS"] = len(doc.Accessors)
	doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1, ComponentType: glComponentF32, Count: n, Type: "SCALAR"})
}
