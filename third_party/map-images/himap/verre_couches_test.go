// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-12-05.

package himap

import (
	"image"
	"math"
	"testing"
)

// TestVerreCouches: a d6e5b80a material with a color layer is blended with its layers kept, its
// coverage the mean of saturate(scale x linear(red) + bias) over its alpha map, and the GLB carries
// its alpha scalars.
func TestVerreCouches(t *testing.T) {
	a := &AlphaFilm{Carte: 0xf82cb0bf, Echelle: 1}
	couleur := &Couches{Couches: []Couche{{Sorte: CoucheCouleur}}}
	mat := Materiau{ID: 0x2a1757f1, Shader: 0xd6e5b80a, Melange: MelangeAlpha, Couches: couleur, VerreCouches: a}
	if mat.Opaque() || !mat.CouchesExportees() {
		t.Fatalf("opaque %v, layers exported %v; want blended with layers", mat.Opaque(), mat.CouchesExportees())
	}
	if _, ok := mat.Couverture(nil); ok {
		t.Error("a coverage before the alpha map is read")
	}

	img := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	img.Pix[0], img.Pix[4] = 119, 255 // stored 0.467 and 1: linear about 0.184 and 1
	m := &MaillageMonde{
		Materiaux:       map[uint32]Materiau{1: mat},
		TexturesCouches: map[uint32]Texture{0xf82cb0bf: {Image: img}},
	}
	m.calculeCouverturesFilms()
	got, ok := m.Materiaux[1].Couverture(nil)
	want := (float64(srgbVersLineaire(119)) + 1) / 2
	if !ok || math.Abs(got-want) > 1e-6 {
		t.Errorf("coverage %v ok %v, want %v", got, ok, want)
	}

	if verreCouchesParNoms(0x71ea41c5, nil, postprocessLu{}) != nil {
		t.Error("a shader outside shadersVerreCouches reads a layered glass alpha")
	}
	if x := (AlphaFilm{Echelle: 1, Biais: 0.5, Densite: 0.2}).extrasVerre(); x != (VerreCouchesExtras{AlphaScale: 1, AlphaBias: 0.5, AlphaDensity: 0.2}) {
		t.Errorf("extras %+v", x)
	}
}
