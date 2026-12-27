// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d): tests for probe_assign.go and glb_plantes.go sondesAvecPlantes.
package himap

import (
	"math"
	"reflect"
	"testing"
)

// The probes of materials that instanced groups draw are those of their triangles baked in one group:
// the merged group's first, then every placement's.
func TestSondesAvecPlantesCommeFusionnees(t *testing.T) {
	const mur, plante = 0x386fcb20, 0x5ce3f978
	tab := TablePlantes{Instances: map[ClePlante][]InstancePlante{{RTGO: mur}: nil, {RTGO: plante}: nil}}
	m := &MaillageMonde{}
	var poses [2][]Instance // structure, decor
	for i := range 40 {
		in := posePlanteTest([]uint32{mur, plante}[i%2], i, i%3 == 0)
		in.MeshIndex = 0
		in.Position = [3]float64{float64(i%9) * 3, float64(i%7) * 4, float64(i%5) - 2}
		in.Materiaux = []uint32{0xa0 + uint32(i%4), 0xb0}
		decor := i%4 == 1
		if !m.routePlante(tab, bandeTest(21+i%2, 0.4, true), in, decor, false, 1) {
			t.Fatal("a placement stayed in the merge")
		}
		if decor {
			poses[1] = append(poses[1], in)
		} else {
			poses[0] = append(poses[0], in)
		}
	}
	for i := range 6 { // the merged group draws some of the same materials, and one of its own
		in := posePlanteTest(7, i, false)
		in.Materiaux = []uint32{0xa0 + uint32(i), 0xb0}
		m.Structure.ajoute(bandeTest(9, 1, true), in, MargeBornageInstance)
	}
	var probes []ProbeReflexion
	for i := range 25 {
		probes = append(probes, ProbeReflexion{Position: [3]float64{float64(i%5) * 8, float64(i/5) * 7, float64(i%3)*4 - 3}})
	}

	want := map[bool]map[uint32]int{false: {}, true: {}}
	for i, decor := range []bool{false, true} {
		base := []*GroupeMaillage{&m.Structure, &m.Decor}[i]
		for _, id := range []uint32{0xa0, 0xa1, 0xa2, 0xa3, 0xb0} {
			var fondu GroupeMaillage
			ajoute := func(x, y, z float32) { fondu.Sommets = append(fondu.Sommets, x, y, z) }
			for _, v := range base.Indices[id] {
				ajoute(base.Sommets[3*v], base.Sommets[3*v+1], base.Sommets[3*v+2])
			}
			place := false
			for k := range m.Plantes {
				if p := &m.Plantes[k]; p.Decor == decor {
					for _, pose := range p.poses {
						for _, v := range p.Maillage.Indices[id] {
							s := p.Maillage.Sommets[3*v:]
							w := pose.LocalToWorld([3]float64{float64(s[0]), float64(s[1]), float64(s[2])})
							ajoute(float32(w[0]), float32(w[1]), float32(w[2]))
							place = true
						}
					}
				}
			}
			if !place {
				continue
			}
			ix := make([]uint32, len(fondu.Sommets)/3)
			for k := range ix {
				ix[k] = uint32(k)
			}
			want[decor][id] = probeForIndices(&fondu, ix, probes)
		}
	}
	got := sondesAvecPlantes(m, probes)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("probes %v, want %v", got, want)
	}
	if len(want[false]) < 4 || len(want[true]) < 2 {
		t.Fatalf("the made-up groups draw too few materials: %v", want)
	}

	// The merged group keeps those, and gives its other materials their own triangles' probe.
	groupe := probesOfGroup(&m.Structure, got[false], probes)
	for id, ix := range m.Structure.Indices {
		p, partage := got[false][id]
		if !partage {
			p = probeForIndices(&m.Structure, ix, probes)
		}
		if groupe[id] != p {
			t.Fatalf("material %x takes probe %d, want %d", id, groupe[id], p)
		}
	}
}

// facing keeps the side the vertex normals name, and refuses a group that faces every way.
func TestFacing(t *testing.T) {
	sol := &GroupeMaillage{Sommets: []float32{0, 0, 0, 2, 0, 0, 0, 2, 0, 2, 2, 0}}
	ix := []uint32{0, 1, 2, 1, 3, 2}
	if n, ok := facing(sol, ix); !ok || n != [3]float64{0, 0, 1} {
		t.Fatalf("a floor faces %v (%v), want up", n, ok)
	}
	for range 4 {
		sol.Normales = append(sol.Normales, 0, 0, -1)
	}
	if n, ok := facing(sol, ix); !ok || n[2] != -1 {
		t.Fatalf("a floor lit from below faces %v (%v), want down", n, ok)
	}
	if n, ok := facing(sol, []uint32{0, 1, 2, 2, 1, 0}); ok || math.Abs(n[2]) > 0 {
		t.Fatalf("a sheet drawn from both sides faces %v", n)
	}
}
