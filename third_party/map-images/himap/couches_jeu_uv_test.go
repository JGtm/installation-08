// LOCAL-CHANGE (infinite-theater-3d, onyx): ported from infinite-library decode/layer-uv-streams
// (couches_jeu_uv_test.go); onyx's couchesDuMateriau takes no shader defaults.
package himap

import "testing"

// TestCouchesDuMateriauJeuDuShader: a level shader's template layers take the UV set its own
// pixel program samples them on (jeuxCouchesParShader, docs/research/layer-uv-streams.md):
// 68dc3af4 (Live Fire's rock walls) reads layers and mask on set 1, 423f2050 on set 2.
func TestCouchesDuMateriauJeuDuShader(t *testing.T) {
	n1 := nomsCouches[0]
	params := ParametresShader{nomMasqueMacro: 0, n1.couleur: 100}
	pp := postprocessLu{textures: map[int]uint32{0: 0xA, 100: 0xC1}, transfos: map[int]int{0: -1, 100: -1}, constantes: make([]byte, 512)}
	lecteur := func(uint32) ParametresShader { return params }
	for _, c := range []struct {
		shader uint32
		want   int
	}{{0x68dc3af4, 1}, {0xab55b27e, 1}, {0xdab25910, 0}, {0x423f2050, jeuUVNiveau}, {0x00000001, jeuUVNiveau}} {
		got := couchesDuMateriau(c.shader, lecteur, pp)
		if got == nil {
			t.Fatalf("shader %08x: no layers", c.shader)
		}
		if got.JeuUV != c.want {
			t.Errorf("shader %08x: layer set %d, want %d", c.shader, got.JeuUV, c.want)
		}
	}
}

// TestJeuxDesCouches9a933a15: Live Fire's hazard strip material 9e83bb08 (shader 9a933a15)
// samples layer 1 on TEXCOORD2 (set 2) and layer 2 on TEXCOORD0.xy (set 0) (pixel program
// e44296be, the Library's TestLayerUVSetCensus); a layer outside the template keeps the
// material's set.
func TestJeuxDesCouches9a933a15(t *testing.T) {
	want := map[int]int{1: 2, 2: 0, 3: 2, 4: 2}
	got := jeuxParCoucheParShader[0x9a933a15]
	for n, j := range want {
		if got[n] != j {
			t.Fatalf("9a933a15 layer %d: set %d, want %d (table %v)", n, got[n], j, got)
		}
	}
	c := &Couches{JeuUV: jeuCouchesDuShader(0x9a933a15, jeuUVNiveau), Couches: []Couche{{Rang: 0}, {Rang: 1}, {Rang: 3}}}
	jeuxDesCouches(0x9a933a15, c)
	if c.JeuUV != jeuUVNiveau || c.Couches[0].JeuUV != nil || c.Couches[2].JeuUV != nil {
		t.Fatalf("material set %d, layer 1 %v, layer 4 %v: want 2, nil, nil", c.JeuUV, c.Couches[0].JeuUV, c.Couches[2].JeuUV)
	}
	if c.Couches[1].JeuUV == nil || *c.Couches[1].JeuUV != 0 {
		t.Fatalf("layer 2: %v, want set 0", c.Couches[1].JeuUV)
	}
	hors := &Couches{JeuUV: jeuUVNiveau, Couches: []Couche{{HorsGabarit: true}, {Rang: 1}}}
	jeuxDesCouches(0x9a933a15, hors)
	if hors.Couches[0].JeuUV != nil {
		t.Fatalf("a layer outside the template took a set")
	}
	if c := (&Couches{JeuUV: jeuUVNiveau, Couches: []Couche{{Rang: 1}}}); true {
		jeuxDesCouches(0x423f2050, c)
		if c.Couches[0].JeuUV != nil {
			t.Fatalf("423f2050 is not mixed, layer took a set")
		}
	}
}
