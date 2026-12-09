// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

import (
	"path/filepath"
	"testing"
)

// TestCohRechargeGamefiles pins the coh texture Recharge's ceiling (mat_749bec71) and hallway
// (mat_3b22605a) bind (infinite-library coh-binding.md): bitm acf0ebf4, found through the
// parameter's ordinal register (the shdv octet 2 is no byte offset), not the shader's 1x1 default
// 7e8f084b.
func TestCohRechargeGamefiles(t *testing.T) {
	racine, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	mod := filepath.Join(racine, "pc", "levels", "multi", "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	mats, _ := CheminsMateriaux(racine, mod)
	idxMat, err := NewModuleIndex(mats...)
	if err != nil {
		t.Fatal(err)
	}
	defer idxMat.Close()
	geo, _ := GeometrySearchPathMonde(racine, mod)
	idxGeo, err := NewModuleIndex(geo...)
	if err != nil {
		t.Fatal(err)
	}
	defer idxGeo.Close()
	table, _ := LitMateriaux(idxMat, idxGeo, idxMat.EntreesDuGroupe(GroupeMateriau))
	for _, id := range []uint32{0x749bec71, 0x3b22605a} {
		m, ok := table[id]
		if !ok {
			t.Fatalf("material %08x not read", id)
		}
		if m.Couches == nil || m.Couches.HauteurNiveau == nil {
			t.Fatalf("material %08x: no coh height source", id)
		}
		h := m.Couches.HauteurNiveau
		if h.Texture != 0xacf0ebf4 {
			t.Errorf("material %08x: coh texture %08x, want acf0ebf4", id, h.Texture)
		}
		t.Logf("material %08x: coh %08x variant %s transform %+v", id, h.Texture, h.Variante, h.Transfo)
	}
}
