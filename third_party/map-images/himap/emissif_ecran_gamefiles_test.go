// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

import (
	"path/filepath"
	"testing"
)

// TestEcranRechargeGamefiles pins what Recharge's Elevator wall screen (mat_ce6349de, shader
// 170fd0e8) binds, as the game's 01f8ba5a reads it: the picture at slot 104 on UV2, the scanline
// at slot 156 (bitm f7fb2456, scale 16, panning 0.005, remap 0.85 / 0.15) and the control map at
// slot 68 (bitm b3424873, roughness remap 0.95 / 0.05), each listed for the build to read
// (Emissif.bitmaps).
func TestEcranRechargeGamefiles(t *testing.T) {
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
	const id = 0xce6349de
	table, _ := LitMateriaux(idxMat, idxGeo, []uint32{id})
	m, ok := table[id]
	if !ok || m.Shader != 0x170fd0e8 {
		t.Fatalf("material %08x: %+v", id, m)
	}
	e := m.Emissif
	if e == nil || !e.Ecran || e.Montant != 1 || e.Bitmap != 0x2a2bdabc || e.JeuBitmap != jeuUVNiveau {
		t.Fatalf("emissif %+v", e)
	}
	s := e.Scanline
	if s == nil || s.Bitmap != 0xf7fb2456 || s.Transfo.Echelle != [2]float32{16, 16} {
		t.Fatalf("scanline %+v", s)
	}
	if abs32(s.Panning-0.005) > 1e-5 || abs32(s.Blanc-0.85) > 1e-5 || abs32(s.Noir-0.15) > 1e-5 {
		t.Fatalf("scanline terms %+v", s)
	}
	if k := e.Controle; k == nil || k.Bitmap != 0xb3424873 {
		t.Fatalf("controle %+v", k)
	}
	// Its roughness remap (01f8ba5a:198-199): the glass (red 0) is 0.05, glossy.
	if k := e.Controle; abs32(k.RugositeBlanc-0.95) > 1e-5 || abs32(k.RugositeNoir-0.05) > 1e-5 {
		t.Fatalf("remap de rugosite %+v", k)
	}
	if got := e.bitmaps(); len(got) != 3 || got[1] != 0xf7fb2456 || got[2] != 0xb3424873 {
		t.Fatalf("bitmaps %08x", got)
	}
	t.Logf("scanline %+v controle %+v", *s, *e.Controle)
	// The picture's alpha is mostly low (the shader never reads it): written opaque, its RGB is
	// kept as it is, not times its alpha (couleurOpaque).
	img, err := LitBitmap(idxGeo, e.Bitmap, 1024)
	if err != nil {
		t.Fatal(err)
	}
	p := img.Image.Pix
	bas, n, rgb, rgbOpaque := 0, len(p)/4, 0.0, 0.0
	o := couleurOpaque(img.Image).Pix
	for i := 0; i+3 < len(p); i += 4 {
		if p[i+3] < 64 {
			bas++
		}
		rgb += float64(p[i]) + float64(p[i+1]) + float64(p[i+2])
		rgbOpaque += float64(o[i]) + float64(o[i+1]) + float64(o[i+2])
	}
	if bas < n/2 || rgbOpaque != rgb {
		t.Fatalf("picture %08x: %d of %d pixels under alpha 64, RGB sum %v kept as %v", e.Bitmap, bas, n, rgb, rgbOpaque)
	}
	t.Logf("picture %08x: %d of %d pixels under alpha 64, mean RGB %.2f", e.Bitmap, bas, n, rgb/float64(3*n))
	// The surface under the picture: one color layer, bitmap 71551af0 (bc1, a dark grey panel
	// sheet), the G-buffer albedo 01f8ba5a writes raw (SV_Target2).
	if m.Couches == nil || len(m.Couches.Couches) != 1 || m.Couches.Couches[0].Bitmap != 0x71551af0 {
		t.Fatalf("couches %+v", m.Couches)
	}
	// Recharge's other screens (battery plates, Workstation D, Destructible Keypad B): their
	// control maps and roughness remaps, logged.
	autres := []uint32{0xf4a93bae, 0x80720543, 0x384ae004}
	table, _ = LitMateriaux(idxMat, idxGeo, autres)
	for _, a := range autres {
		if m, ok := table[a]; ok && m.Emissif != nil && m.Emissif.Controle != nil {
			t.Logf("%08x montant %v controle %+v", a, m.Emissif.Montant, *m.Emissif.Controle)
		} else {
			t.Logf("%08x: no screen control map (%+v)", a, m.Emissif)
		}
	}
}

func abs32(v float32) float32 {
	if v < 0 {
		return -v
	}
	return v
}
