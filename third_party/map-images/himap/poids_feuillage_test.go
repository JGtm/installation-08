// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): tests of poids_feuillage.go, without game files.

import (
	"slices"
	"testing"
)

// TestPoidsDuTampon: w is byte 3 / 255 of each record; an all-zero stream (the bark) reads nil.
func TestPoidsDuTampon(t *testing.T) {
	got := poidsDuTampon([]byte{9, 0, 9, 0, 1, 2, 3, 255, 0, 0, 0, 51}, 3)
	if !slices.Equal(got, []float32{0, 1, 0.2}) {
		t.Fatalf("weights %v", got)
	}
	if poidsDuTampon(make([]byte, 8), 2) != nil {
		t.Fatal("an all-zero stream must read nil")
	}
	if poidsDuTampon(make([]byte, 4), 2) != nil {
		t.Fatal("a short stream must read nil")
	}
}

// TestAjoutePoids: the group's weights stay aligned with its vertices, a mesh without weights
// (before or after a weighted one) taking 0.
func TestAjoutePoids(t *testing.T) {
	id := Instance{Scale: [3]float64{1, 1, 1}, Forward: [3]float64{1, 0, 0}, Left: [3]float64{0, 1, 0}, Up: [3]float64{0, 0, 1}}
	sans := &Mesh{Vertices: make([][3]float64, 2)}
	avec := &Mesh{Vertices: make([][3]float64, 2), PoidsFeuillage: []float32{0.5, 1}}
	var g GroupeMaillage
	for _, m := range []*Mesh{sans, avec, sans} {
		g.ajoute(m, id, 1e9)
	}
	if !slices.Equal(g.PoidsFeuillage, []float32{0, 0, 0.5, 1, 0, 0}) {
		t.Fatalf("weights %v", g.PoidsFeuillage)
	}
	var h GroupeMaillage
	h.ajoute(sans, id, 1e9)
	if h.PoidsFeuillage != nil {
		t.Fatal("a group without a weighted mesh must carry no weights")
	}
}

// TestPoidsSeulementSurTransmission: `_POIDS` is written only on a geometry a placement draws with
// a transmitting material; another geometry keeps its attributes as before.
func TestPoidsSeulementSurTransmission(t *testing.T) {
	for _, c := range []struct {
		transmet uint32
		veut     bool
	}{{5, true}, {6, true}, {99, false}} {
		pv := posesDeTest()
		pv.Geometries[0].Maillage.PoidsFeuillage = []float32{0, 0.5, 1}
		pv.gardePoidsFeuillage(func(id uint32) bool { return id == c.transmet })
		doc := &gltfDoc{}
		ajoutePosesVariante(doc, &tamponGLB{}, pv, func(id uint32) int { return int(id) })
		_, ok := doc.Meshes[0].Primitives[0].Attributes["_POIDS"]
		if ok != c.veut {
			t.Fatalf("material %d: _POIDS written %v, want %v", c.transmet, ok, c.veut)
		}
		if ok {
			a := doc.Accessors[doc.Meshes[0].Primitives[0].Attributes["_POIDS"]]
			if a.Type != "SCALAR" || a.Count != 3 || a.ComponentType != glComponentF32 {
				t.Fatalf("_POIDS accessor %+v", a)
			}
		}
	}
}
