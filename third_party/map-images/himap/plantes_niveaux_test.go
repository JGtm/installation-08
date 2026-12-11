// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): tests for plantes_niveaux.go.
package himap

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

// Records: 0 serves levels 0-1 (today's, 900 tris), 1 serves level 2 (300), 2 and 3 together
// serve level 3 (100 + 50), 4 serves level 4 but holds more than today's (capped to today's),
// nothing serves level 5, 6 serves level 6 (20).
func TestNiveauxParRangs(t *testing.T) {
	flags := []uint16{0b11, 0b100, 0b1000, 0b1000, 0b10000, 0, 0b1000000}
	tris := []int{900, 300, 100, 50, 2000, 10, 20}
	geo, sets := niveauxParRangs(flags, tris, 0)
	if want := []int{0, 0, 1, 2, 0, -1, 3}; !reflect.DeepEqual(geo, want) {
		t.Fatalf("geo %v, want %v", geo, want)
	}
	if want := [][]int{{1}, {2, 3}, {6}}; !reflect.DeepEqual(sets, want) {
		t.Fatalf("sets %v, want %v", sets, want)
	}
	if g, s := niveauxParRangs([]uint16{0, 0}, []int{5, 3}, 0); g != nil || s != nil {
		t.Fatalf("no flags: %v %v, want none", g, s)
	}
}

// TestAjoutePlantesNiveaux: a plant group carries its coarser levels (mirrored winding too) and the
// node names them as node-less meshes with each level's geometry.
func TestAjoutePlantesNiveaux(t *testing.T) {
	const plante = 0x5ce3f978
	tab := TablePlantes{Instances: map[ClePlante][]InstancePlante{{RTGO: plante, Mesh: 1}: nil}}
	grossier := &Mesh{Vertices: [][3]float64{{0, 0, 0}, {1, 0, 0}, {0, 1, 0}}, Triangles: [][3]int{{0, 1, 2}},
		Parts: []PartMaillage{{Materiau: 0, Debut: 0, Compte: 1}}}
	appels := 0
	m := &MaillageMonde{niveauxPlante: func(c ClePlante) ([]int, [][]*Mesh, bool) {
		appels++
		return []int{0, 1, -1}, [][]*Mesh{{grossier}}, true
	}}
	for i, miroir := range []bool{false, false, true} {
		in := posePlanteTest(plante, i, miroir)
		in.LODOverrides = []float32{0, 20, 60}
		m.routePlante(tab, meshPlanteTest(), in, false, false, 7)
	}
	if appels != 2 || len(m.Plantes) != 2 {
		t.Fatalf("%d level reads for %d groups, want one per group (2)", appels, len(m.Plantes))
	}
	for _, p := range m.Plantes {
		if !reflect.DeepEqual(p.GeoNiveau, []int{0, 1, -1}) || len(p.Niveaux) != 1 || p.Niveaux[0].Triangles() != 1 {
			t.Fatalf("group mirror %v: geo %v, %d levels", p.Miroir, p.GeoNiveau, len(p.Niveaux))
		}
		ix := p.Niveaux[0].Indices[0xabc]
		if p.Miroir != (ix[1] > ix[2]) {
			t.Fatalf("mirror %v: winding %v", p.Miroir, ix)
		}
	}
	doc := &gltfDoc{}
	ajoutePlantes(doc, &tamponGLB{}, m.Plantes, nil, func(uint32, int) int { return 0 })
	if len(doc.Nodes) != 2 || len(doc.Meshes) != 4 {
		t.Fatalf("%d nodes, %d meshes; want 2 and 4 (finest + one level each)", len(doc.Nodes), len(doc.Meshes))
	}
	ex := doc.Nodes[0].Extras["levelupPlant"].(map[string]any)
	lm := ex["levelMeshes"].([]int)
	if len(lm) != 1 || lm[0] == *doc.Nodes[0].Mesh || !reflect.DeepEqual(ex["levelGeometry"], []int{0, 1, -1}) {
		t.Fatalf("levelMeshes %v (node mesh %d), levelGeometry %v", lm, *doc.Nodes[0].Mesh, ex["levelGeometry"])
	}
}

// TestAjoutePlantesDebutsNonFinis: the game stores +Inf for a level an instance never reaches; the
// node's `starts` must stay serializable (JSON has no infinity) and keep the same pick, so the
// non-finite tail is cut: a level past the last finite start is never chosen either way.
func TestAjoutePlantesDebutsNonFinis(t *testing.T) {
	const plante = 0x5ce3f978
	inf := float32(math.Inf(1))
	tab := TablePlantes{Instances: map[ClePlante][]InstancePlante{{RTGO: plante, Mesh: 1}: nil}}
	m := &MaillageMonde{}
	for i, debuts := range [][]float32{{0, inf, inf, inf, inf}, {0, 20, inf}, {0, 20, 60}} {
		in := posePlanteTest(plante, i, false)
		in.LODOverrides = debuts
		m.routePlante(tab, meshPlanteTest(), in, false, false, 7)
	}
	doc := &gltfDoc{}
	ajoutePlantes(doc, &tamponGLB{}, m.Plantes, nil, func(uint32, int) int { return 0 })
	if _, err := json.Marshal(doc); err != nil {
		t.Fatalf("document does not serialize: %v", err)
	}
	var got [][]float32
	for _, n := range doc.Nodes {
		got = append(got, n.Extras["levelupPlant"].(map[string]any)["starts"].([][]float32)...)
	}
	want := [][]float32{{0}, {0, 20}, {0, 20, 60}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("starts %v, want %v", got, want)
	}
}
