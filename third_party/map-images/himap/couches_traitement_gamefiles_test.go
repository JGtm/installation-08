//go:build gamefiles

package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the processing kind read from the installed game, on
// the shaders infinite-library composite-dxil.md traced (Streets).

import (
	"path/filepath"
	"testing"
)

// TestTraitementShadersStreetsGameFiles : 3ff284c2 and c30b69aa (pixel programs 3b309bf4 and
// 269c9333) are CompositeDefault, ad1c73c1 (5b53188f, the wet streets) is Default, and Streets'
// 3ff284c2 material 0f8cb1b8 carries the kind on its layers.
func TestTraitementShadersStreetsGameFiles(t *testing.T) {
	root, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	levels, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	a, err := OuvreArsenal(root, filepath.Join(levels, "sgh_streets", "sgh_streets-rtx-new.module"))
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	lire := lecteurTraitements(a.geo)
	for shader, want := range map[uint32]string{0x3ff284c2: "CompositeDefault", 0xc30b69aa: "CompositeDefault", 0xad1c73c1: "Default"} {
		if got := lire(shader); got != want {
			t.Errorf("shader %08x : %q, attendu %q", shader, got, want)
		}
	}
	table, _ := LitMateriaux(a.mats, a.geo, []uint32{0x0f8cb1b8})
	m, ok := table[0x0f8cb1b8]
	if !ok || m.Couches == nil {
		t.Fatalf("materiau 0f8cb1b8 : %+v", m)
	}
	if m.Couches.Traitement != "CompositeDefault" {
		t.Fatalf("materiau 0f8cb1b8 (shader %08x) : traitement %q", m.Shader, m.Couches.Traitement)
	}
}
