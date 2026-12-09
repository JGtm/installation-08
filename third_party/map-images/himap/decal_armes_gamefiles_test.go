//go:build gamefiles

// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// TestCensusDecalGrises: the grey-slab census on the Shock Rifle (Library bcfde03's census,
// one weapon). The decal-rank materials a weapon model draws must each carry a color of
// their own (a baked sheet print, layers, a hard surface, an emission, a stencil color or a
// cut mask); a decal with none of them used to draw as a flat grey rectangle. Before the
// fix the Shock Rifle carried one: material 6c5e3cb2, shader debee329, blend 69 (an
// ambient-occlusion decal). The census counts the grey ones drawn; the ceiling may only go
// down.
func TestCensusDecalGrises(t *testing.T) {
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
	m, err := a.Arme(context.Background(), 0x1a22fee6)
	if err != nil {
		t.Fatal(err)
	}
	grises, totaux, dessins := 0, 0, 0
	for id, mat := range m.Materiaux {
		if !mat.Melange.estDecal() {
			continue
		}
		totaux++
		if mat.SansDessin() {
			continue // left out of the export, never drawn
		}
		dessins++
		sansCouleur := mat.Decal == nil && mat.Couches == nil && mat.Surface == nil &&
			mat.Emissif == nil && mat.Pochoir == nil && mat.Decoupe == nil
		if sansCouleur {
			grises++
			t.Errorf("grey decal drawn: material %08x shader %08x blend %d", id, mat.Shader, int(mat.Melange))
		}
	}
	t.Logf("Shock Rifle: decal materials %d, drawn %d, grey slabs %d (before the fix: 1)", totaux, dessins, grises)
}
