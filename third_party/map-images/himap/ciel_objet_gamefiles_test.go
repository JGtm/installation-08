//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-30.
package himap

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// TestCielObjetLiveFire — Live Fire's sky object as the collection reads it, against the Library's
// measurements (sky-radiance.md): scen e64f24b8, three parts drawn with 1ab64509 (panorama,
// c0146c52, blend 3), 5e78b99a (clouds, c0146c52, blend 3) and 72db3b40 (base, 35556bd9, opaque);
// the panorama's emissive map 31d02b31 and the base's color map f7de74a9 read as HDR, the clouds'
// 831dfe10 as an image. Run alone inside the gamefiles slot.
func TestCielObjetLiveFire(t *testing.T) {
	root, err := DeployRoot()
	if err != nil {
		t.Skip("game not installed:", err)
	}
	carte := filepath.Join(root, "pc", "levels", "multi", "sgh_interlock", "sgh_interlock-rtx-new.module")
	if _, err := os.Stat(carte); err != nil {
		t.Skipf("module absent (%s)", carte)
	}
	opts := OptionsCuisson{RacineDeploy: root, CheminModule: moduleGeometrieTest(t, carte), CheminModuleCarte: carte}
	chemins, err := GeometrySearchPathMonde(opts.RacineDeploy, opts.CheminModule)
	if err != nil {
		t.Fatal(err)
	}
	idx, err := NewModuleIndex(dsEnDernier(opts.RacineDeploy, append(chemins, opts.modulesCarteDeportee()...))...)
	if err != nil {
		t.Fatal(err)
	}
	defer idx.Close()
	c := collecteCielObjet(context.Background(), idx, opts, CapsStandard)
	if c == nil || c.Objet != 0xe64f24b8 || len(c.Parts) != 3 {
		t.Fatalf("sky object = %+v", c)
	}
	want := []struct {
		mat, shader      uint32
		melange          int
		couleur, emissif uint32
	}{
		{0x1ab64509, shaderCielForward, 3, 0, 0x31d02b31},
		{0x5e78b99a, shaderCielForward, 3, 0x831dfe10, 0},
		{0x72db3b40, shaderCielBase, 0, 0xf7de74a9, 0},
	}
	for i, w := range want {
		p := c.Parts[i]
		if p.Materiau != w.mat || p.Shader != w.shader || p.Melange != w.melange || p.CarteCouleur != w.couleur || p.CarteEmissive != w.emissif || p.Constantes == nil {
			t.Errorf("part %d = material %08x shader %08x blend %d color %08x emissive %08x, want %+v", i, p.Materiau, p.Shader, p.Melange, p.CarteCouleur, p.CarteEmissive, w)
		}
	}
	if p := c.Parts[0].Constantes; p == nil || p.IntensiteEmissive != 15 {
		t.Errorf("panorama constants = %+v", p)
	}
	if tx := c.Textures[0x31d02b31]; tx == nil || !tx.HDR || tx.Largeur != 2048 || tx.Hauteur != 1024 {
		t.Errorf("panorama texture = %+v", tx)
	} else {
		t.Logf("panorama %dx%d, %d levels, max %.3f", tx.Largeur, tx.Hauteur, tx.Niveaux, tx.Max)
	}
	if tx := c.Textures[0xf7de74a9]; tx == nil || !tx.HDR {
		t.Errorf("base texture = %+v", tx)
	}
	if tx := c.Textures[0x831dfe10]; tx == nil || tx.HDR || tx.Image == nil {
		t.Errorf("cloud texture = %+v", tx)
	}
	t.Logf("vertices %d, parts %d", len(c.Sommets)/3, len(c.Parts))
}
