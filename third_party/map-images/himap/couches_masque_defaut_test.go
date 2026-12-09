// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import (
	"image"
	"testing"
)

// TestMasqueDefautPorteLeRouge (LOCAL-CHANGE (infinite-theater-3d, onyx)): a Default material's
// layers 2, 3, 4 read the macro mask's R, G, B with or without a height blend (726131b2 pixel
// 23b6bdff L888-950), so its mask is exported with the game's red in A (imageMacroHauteur) even
// when no height setting asks for it; a material of another kind keeps imageMacro.
func TestMasqueDefautPorteLeRouge(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	copy(img.Pix, []byte{10, 20, 30, 40})
	textures := map[uint32]Texture{1: {Image: img}, 2: {Image: img}, 6: {Image: img}}
	couches := func(traitement string) *Couches {
		return &Couches{Masque: 6, Traitement: traitement, Couches: []Couche{
			{Sorte: CoucheCouleur, Bitmap: 1, Transfo: transfoNeutre, Teinte: [3]float32{1, 1, 1}, Opacite: 1},
			{Sorte: CoucheDegrade, Bitmap: 2, Transfo: transfoNeutre, Opacite: 1},
		}}
	}
	for _, tc := range []struct {
		traitement string
		role       roleImage
	}{{"Default", imageMacroHauteur}, {"CompositeDefault", imageMacro}, {"", imageMacro}} {
		cg := &couchesGLB{}
		if err := cg.applique(&gltfDoc{}, &tamponGLB{}, &gltfMaterial{Extras: map[string]any{}}, couches(tc.traitement), textures, nil); err != nil {
			t.Fatal(err)
		}
		if _, ok := cg.images[cleImage{6, tc.role}]; !ok {
			t.Fatalf("%q: mask not written as role %v: %v", tc.traitement, tc.role, cg.images)
		}
	}
}
