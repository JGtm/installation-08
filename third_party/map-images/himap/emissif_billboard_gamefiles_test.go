// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

import (
	"path/filepath"
	"testing"
)

// TestEcranPanneauStreetsGamefiles pins what draws Streets' MMTA departure board in the station
// hall (game reference: halopedia "HINF - Subway Lobby.png"): one mesh (rtgo 62469814, mesh 2,
// instance at (0, -17.3, 3.0)) with two parts. The plate, mat_98b11dff (screens family 170fd0e8),
// samples its picture 2a2bdabc (the UNSC workbench UI atlas) on a UV2 stream that barely moves
// (the board spans about 35 x 4 u16 steps of it), so it is one flat green-tinted field, as in the
// game. The board's content is the other part, mat_872ba12e (holographic sign 6eb5a1b6,
// additive): picture 78424f4d, the MMTA logo, the MAKUPA / HOPE lines, the digits and the 06:51
// clock. A third material, mat_b6eacd21 (6eb5a1b6), lays an RGB subpixel tile (52c22d9c, 16 x 16)
// over it 90 times.
func TestEcranPanneauStreetsGamefiles(t *testing.T) {
	racine, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	mod := filepath.Join(racine, "pc", "levels", "multi", "sgh_streets", "sgh_streets-rtx-new.module")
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
	const plaque, panneau, grille = 0x98b11dff, 0x872ba12e, 0xb6eacd21
	bsps, err := ReadModuleInstances(mod)
	if err != nil {
		t.Fatal(err)
	}
	trouve := false
	for _, b := range bsps {
		for _, in := range b.Instances {
			if in.QuickDeleted() || in.RuntimeGeoID() != 0x62469814 || in.MeshIndex != 2 {
				continue
			}
			tag, blob, err := idxGeo.ExtractWithResources(in.RuntimeGeoID())
			if err != nil {
				t.Fatal(err)
			}
			a, err := NewRuntimeGeoAsset(tag, blob)
			if err != nil {
				t.Fatal(err)
			}
			m := a.Mesh(in.MeshIndex)
			parts := map[uint32]int{}
			for _, p := range m.Parts {
				if p.Materiau >= 0 && p.Materiau < len(in.Materiaux) {
					parts[in.Materiaux[p.Materiau]] += p.Compte
				}
			}
			if parts[plaque] == 0 || parts[panneau] == 0 {
				t.Fatalf("mesh parts %v: want the plate %08x and the board %08x", parts, uint32(plaque), uint32(panneau))
			}
			// The plate's UV2 is its own stream (not set 1's in its place), nearly constant.
			l, _ := a.chooseLOD(in.MeshIndex)
			if a.emplacementUV(l, 2) < 0 {
				t.Fatal("the board mesh has no UV2 stream")
			}
			trouve = true
		}
	}
	if !trouve {
		t.Fatal("no instance of rtgo 62469814 mesh 2")
	}
	table, _ := LitMateriaux(idxMat, idxGeo, []uint32{plaque, panneau, grille})
	for id, want := range map[uint32][2]uint32{plaque: {0x170fd0e8, 0x2a2bdabc}, panneau: {0x6eb5a1b6, 0x78424f4d}, grille: {0x6eb5a1b6, 0x52c22d9c}} {
		m, ok := table[id]
		if !ok || m.Shader != want[0] || m.Emissif == nil || m.Emissif.Bitmap != want[1] {
			t.Fatalf("%08x: %+v, want shader %08x picture %08x", id, m.Emissif, want[0], want[1])
		}
	}
	if !table[plaque].Emissif.Ecran || table[panneau].Melange != 1 || table[panneau].Emissif.Bordure == nil {
		t.Fatalf("plate ecran %v, board blend %v border %v", table[plaque].Emissif.Ecran, table[panneau].Melange, table[panneau].Emissif.Bordure)
	}
}
