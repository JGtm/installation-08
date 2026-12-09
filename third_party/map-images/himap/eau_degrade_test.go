// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library ff8181bf
// (eau_test.go there).
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestCouchesEau(t *testing.T) {
	cst := make(lecteurConstantes, 32)
	for i, v := range []float32{0.031, 0.040, 0.028, 0, 0.017, 0.030, 0.032, 0} {
		binary.LittleEndian.PutUint32(cst[4*i:], math.Float32bits(v))
	}
	params := ParametresShader{nomEauBrouillardHaut: 0, nomEauBrouillardBas: 16}
	tr := Transfo{Echelle: [2]float32{0.163, 0.163}}
	generique := &Couches{Couches: []Couche{{Bitmap: 0x2dd8bc65, Transfo: tr, Teinte: [3]float32{1, 1, 1}, Opacite: 1}}}

	c := couchesEau(generique, params, cst)
	if len(c.Couches) != 1 {
		t.Fatalf("layers = %d, want 1", len(c.Couches))
	}
	k := c.Couches[0]
	if k.Sorte != CoucheDegrade || !k.IndiceRouge {
		t.Errorf("not a flat gradient layer: %+v", k)
	}
	want := [3]float32{0.024, 0.035, 0.030}
	for i := range want {
		if math.Abs(float64(k.Milieu[i]-want[i])) > 1e-6 || k.Haut != k.Milieu || k.Bas != k.Milieu {
			t.Errorf("color = %v %v %v, want flat %v", k.Haut, k.Milieu, k.Bas, want)
			break
		}
	}
	if k.Normale != 0x2dd8bc65 || k.TransfoNormale != tr {
		t.Errorf("normal = %08x %+v, want the ripple map 2dd8bc65 at its transform", k.Normale, k.TransfoNormale)
	}

	if got := couchesEau(generique, ParametresShader{}, cst); got != generique {
		t.Errorf("a shader without fog colors must keep its layers")
	}
}
