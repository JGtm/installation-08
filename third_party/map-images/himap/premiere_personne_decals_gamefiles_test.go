//go:build gamefiles

// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// TestPremierePersonneDecals: the Shock Rifle's first-person rig model (the gun on screen in
// first person), through the skinned writer's own decal handling. EcritGLBPeauAnime writes
// through documentPeau's documentGLB, which retires the decals left out of the export
// (retireSansDessin, decal.go) exactly as the weapons' EcritGLB does; the rig's model is
// retired the same way here, and what the export carries must be: no triangle of a left-out
// (relief-only, colorless) decal-rank material in any group, and every colored sheet decal its
// sheet, whose green bakes the coverage to alpha (decalPrint).
func TestPremierePersonneDecals(t *testing.T) {
	root, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	module := filepath.Join(root, "pc", "levels", "multi", "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	if _, err := os.Stat(module); err != nil {
		t.Skip(err)
	}
	a, err := OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	// Shock Rifle: 0x1a22fee6.
	r, err := a.RigPremierePersonne(context.Background(), 0x1a22fee6, nil)
	if err != nil {
		t.Fatal(err)
	}
	m := r.Modele.Maillage
	// The same function the writer runs on this model before it writes.
	m.retireSansDessin()
	totaux, sortis, imprimees := 0, 0, 0
	for _, mat := range m.Materiaux {
		if !mat.Melange.estDecal() {
			continue
		}
		totaux++
		if mat.SansDessin() {
			sortis++
		} else if mat.decalImprime() {
			imprimees++
		}
	}
	sans := func(id uint32) bool {
		source := id
		if t, ok := m.teintesForge[id]; ok {
			source = t.source
		}
		mat, connu := m.Materiaux[source]
		return connu && mat.SansDessin()
	}
	for _, g := range []*GroupeMaillage{&m.Structure, &m.Terrain, &m.Decor, &m.Ombre} {
		for id := range g.Indices {
			if sans(id) {
				t.Errorf("left-out decal %08x keeps triangles in the rig", id)
			}
		}
	}
	for id, mat := range m.Materiaux {
		if mat.Decal != nil && mat.Decal.Coloree && mat.Decal.Feuille == 0 {
			t.Errorf("colored decal %08x carries no sheet: no coverage to bake", id)
		}
	}
	t.Logf("Shock Rifle rig: decal materials %d, left out %d, colored sheets %d", totaux, sortis, imprimees)
}
