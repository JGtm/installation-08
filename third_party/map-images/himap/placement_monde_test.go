// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d): tests for placement_monde.go.
package himap

import (
	"context"
	"math"
	"reflect"
	"runtime"
	"sync/atomic"
	"testing"
)

// routePlante places one piece by itself: in its instanced group (true) when TablePlantes.prend takes it.
func (m *MaillageMonde) routePlante(t TablePlantes, mesh *Mesh, in Instance, estDecor, horsPasse bool, sbsp uint32) bool {
	if !t.prend(mesh, in, horsPasse) {
		return false
	}
	feuillage := t.Feuillage[ClePlante{RTGO: in.RuntimeGeoID(), Mesh: in.MeshIndex}]
	if i, nouveau := m.placePlante(clePlante(in, estDecor), in, estDecor, feuillage, sbsp); nouveau {
		m.geometriePlante(&m.Plantes[i], mesh, in)
	}
	return true
}

// placeUneAUne is what preparePieces, rangePieces and fond do together, one piece after another.
func (m *MaillageMonde) placeUneAUne(b *BilanCuisson, bsp BSPInstances, plantes TablePlantes, lis lecteurMaille) {
	for _, in := range bsp.Instances {
		if in.QuickDeleted() || in.ProjecteurOmbre() {
			continue
		}
		mesh, horsPasse := lis(ClePlante{RTGO: in.RuntimeGeoID(), Mesh: in.MeshIndex})
		if mesh == nil {
			continue
		}
		decor := EstDecorGrossier(mesh, in, AireMaxTriangleJouable)
		g := &m.Structure
		switch {
		case horsPasse:
			g = &m.Ombre
		case decor:
			g = &m.Decor
			b.EcarteesDecor++
		default:
			b.Dessinees++
		}
		if !m.routePlante(plantes, mesh, in, decor, horsPasse, bsp.GlobalID) {
			g.Instances++
			m.HorsBoite += g.ajoute(mesh, in, MargeBornageInstance)
		}
	}
}

// bandeTest is a strip of n triangles about `cote` wide, in two parts of two materials, with a first UV
// set and, when asked, normals.
func bandeTest(n int, cote float64, normales bool) *Mesh {
	m := &Mesh{Parts: []PartMaillage{{Materiau: 0, Debut: 0, Compte: n / 2}, {Materiau: 1, Debut: n / 2, Compte: n - n/2}}}
	for i := range n + 2 {
		m.Vertices = append(m.Vertices, [3]float64{float64(i) * cote / 2, float64(i%2) * cote, math.Sin(float64(i)) * cote / 9})
		m.UV[0] = append(m.UV[0], [2]float32{float32(i), float32(i % 3)})
		if normales {
			m.Normales = append(m.Normales, decodeNormale(uint32(i*7919+n)))
		}
	}
	for i := range n {
		m.Triangles = append(m.Triangles, [3]int{i, i + 1, i + 2})
	}
	return m
}

// structureTest is a structure that places its meshes in turn, each placement elsewhere: fine and coarse
// ones, mirrored, half out of their box, deleted, shadow volumes, and one that cannot be read.
func structureTest(sbsp uint32, n int, mailles []ClePlante) BSPInstances {
	bsp := BSPInstances{GlobalID: sbsp}
	for i := range n {
		c := mailles[(5*i+i/7)%len(mailles)]
		in := posePlanteTest(c.RTGO, i, i%5 == 0)
		in.MeshIndex = c.Mesh
		in.Position = [3]float64{float64(i%17) - 8, float64(i%13) - 6, float64(i % 7)}
		in.Materiaux = []uint32{0xa0 + uint32(i%3), 0xb0}
		in.LODOverrides = []float32{0, float32(i)}
		switch {
		case i%11 == 3:
			in.AABBMax = [3]float64{in.Position[0] + 0.3, 100, 100}
		case i%19 == 4:
			in.Flags2 = FlagQuickDeleted
		case i%23 == 5:
			in.MeshFlags = FlagMeshCustomShadowCaster
		}
		bsp.Instances = append(bsp.Instances, in)
	}
	return bsp
}

// The pieces of two structures placed on every core stand as they do placed one after another.
func TestPiecesPlaceesEnsembleCommeUneAUne(t *testing.T) {
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(8))
	fine, large, ombre, illisible, grosse := ClePlante{RTGO: 1}, ClePlante{RTGO: 2, Mesh: 3}, ClePlante{RTGO: 3}, ClePlante{RTGO: 4}, ClePlante{RTGO: 5, Mesh: 1}
	for _, normales := range []bool{true, false} { // without: one mesh lacks them, and its group drops them
		mailles := map[ClePlante]*Mesh{
			fine: bandeTest(40, 0.05, true), large: bandeTest(6, 3, normales), ombre: bandeTest(9, 0.05, true),
			grosse: bandeTest(6000, 0.02, true), {RTGO: 1, Mesh: 1}: bandeTest(12, 0.04, normales),
		}
		lis := func(c ClePlante) (*Mesh, bool) { return mailles[c], c == ombre }
		cles := []ClePlante{fine, large, ombre, illisible, grosse, {RTGO: 1, Mesh: 1}}
		structures := []BSPInstances{structureTest(0x10, 700, cles), structureTest(0x20, 90, cles)}
		// The big mesh and the fine one are instanced; the plain placements of both stay inside their box.
		plantes := TablePlantes{Instances: map[ClePlante][]InstancePlante{fine: nil, grosse: nil}, Feuillage: map[ClePlante]bool{fine: true}}
		niveaux := func(c ClePlante) ([]int, [][]*Mesh, bool) {
			return []int{0, 1}, [][]*Mesh{{mailles[c], mailles[large]}}, true
		}

		var bilans [2]BilanCuisson
		var dessinees atomic.Int64
		ensemble, uneAUne := &MaillageMonde{niveauxPlante: niveaux}, &MaillageMonde{niveauxPlante: niveaux}
		var fondues piecesFondues
		for _, bsp := range structures {
			pieces := ensemble.preparePieces(context.Background(), bsp, plantes, lis, func() { dessinees.Add(1) })
			ensemble.rangePieces(&bilans[0], pieces, plantes, bsp.GlobalID, lis, &fondues)
			uneAUne.placeUneAUne(&bilans[1], bsp, plantes, lis)
		}
		ensemble.fond(fondues)

		if ensemble.Structure.Triangles() == 0 || ensemble.Decor.Triangles() == 0 || ensemble.Ombre.Triangles() == 0 || len(ensemble.Plantes) < 4 || ensemble.HorsBoite == 0 {
			t.Fatalf("the made-up structures miss a case: %d, %d and %d triangles, %d instanced groups, %d out of their box",
				ensemble.Structure.Triangles(), ensemble.Decor.Triangles(), ensemble.Ombre.Triangles(), len(ensemble.Plantes), ensemble.HorsBoite)
		}
		if got := len(ensemble.Decor.Normales) > 0; got != normales {
			t.Fatalf("scenery with normals: %v, want %v", got, normales)
		}
		for _, g := range []struct {
			nom         string
			avec, seule *GroupeMaillage
		}{{"structure", &ensemble.Structure, &uneAUne.Structure}, {"decor", &ensemble.Decor, &uneAUne.Decor}, {"ombre", &ensemble.Ombre, &uneAUne.Ombre}} {
			if !reflect.DeepEqual(g.avec, g.seule) {
				t.Errorf("normals %v: the group %s differs (%d and %d vertices)", normales, g.nom, len(g.avec.Sommets)/3, len(g.seule.Sommets)/3)
			}
		}
		if !reflect.DeepEqual(ensemble.Plantes, uneAUne.Plantes) {
			t.Errorf("normals %v: the instanced groups differ (%d and %d)", normales, len(ensemble.Plantes), len(uneAUne.Plantes))
		}
		if !reflect.DeepEqual(bilans[0], bilans[1]) || ensemble.HorsBoite != uneAUne.HorsBoite {
			t.Errorf("counts %+v and %d, want %+v and %d", bilans[0], ensemble.HorsBoite, bilans[1], uneAUne.HorsBoite)
		}
		if n := bilans[0].Dessinees + bilans[0].EcarteesDecor + ensemble.Ombre.Instances; int(dessinees.Load()) != n {
			t.Errorf("progress counted %d pieces, %d drawn", dessinees.Load(), n)
		}
	}
}

// Meshes joined to a group that already holds some, the third of them the first with weights.
func TestFusionneCommeAjoute(t *testing.T) {
	in := posePlanteTest(1, 0, true)
	in.Materiaux = []uint32{7, 8}
	pese := bandeTest(5, 1, true)
	for i := range pese.Vertices {
		pese.PoidsFeuillage = append(pese.PoidsFeuillage, float32(i)/9)
	}
	var want, got GroupeMaillage
	want.ajoute(bandeTest(3, 1, true), in, 0)
	got.ajoute(bandeTest(3, 1, true), in, 0)
	var parts []*GroupeMaillage
	for _, m := range []*Mesh{bandeTest(4, 1, true), pese, bandeTest(6, 1, true)} {
		want.ajoute(m, in, 0)
		p := &GroupeMaillage{}
		p.ajoute(m, in, 0)
		parts = append(parts, p)
	}
	got.fusionne(parts)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("joined %+v, want %+v", got, want)
	}
	if parts[0].Sommets != nil {
		t.Fatal("a joined part keeps its vertices")
	}
}

// A cancelled build places no more.
func TestPiecesAnnulees(t *testing.T) {
	ctx, annule := context.WithCancel(context.Background())
	annule()
	c := ClePlante{RTGO: 1}
	pieces := new(MaillageMonde).preparePieces(ctx, structureTest(1, 30, []ClePlante{c}), TablePlantes{},
		func(ClePlante) (*Mesh, bool) { t.Error("a mesh was read"); return nil, false }, func() { t.Error("a piece was placed") })
	for _, p := range pieces {
		if p.visible {
			t.Fatal("a piece came out")
		}
	}
}

func TestMateriauxTries(t *testing.T) {
	m := &MaillageMonde{Materiaux: map[uint32]Materiau{9: {ID: 9}, 2: {ID: 2}, 0xfffffff0: {ID: 0xfffffff0}, 5: {ID: 5}}}
	var got []uint32
	for _, mat := range m.materiauxTries() {
		got = append(got, mat.ID)
	}
	if want := []uint32{2, 5, 9, 0xfffffff0}; !reflect.DeepEqual(got, want) {
		t.Fatalf("materials in the order %v, want %v", got, want)
	}
}
