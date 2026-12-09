package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the shader's material processing kind reaches the
// GLB's layered materials (couches_traitement.go).

import (
	"encoding/json"
	"image"
	"testing"
)

// TestTraitementDesChaines : the kind is the suffix of the first k_MaterialProcessing string; a
// program that names none (or only the bare prefix) gives "".
func TestTraitementDesChaines(t *testing.T) {
	for _, c := range []struct {
		chaines []string
		want    string
	}{
		{[]string{"$Globals", "struct.MaterialProcessing_CompositeDefault", "k_MaterialProcessingCompositeDefault", "layer2_heightScale"}, "CompositeDefault"},
		{[]string{"k_MaterialProcessingDefault", "k_MaterialProcessingCompositeDefault"}, "Default"},
		{[]string{"k_MaterialProcessing", "layer1_color_map"}, ""},
		{nil, ""},
	} {
		if got := traitementDesChaines(c.chaines); got != c.want {
			t.Fatalf("%v : %q, attendu %q", c.chaines, got, c.want)
		}
	}
}

// TestTraitementExporte : couches.traitement carries the kind, and is absent when none was read.
func TestTraitementExporte(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	for _, want := range []string{"CompositeDefault", ""} {
		c := &Couches{JeuUV: jeuUVNiveau, Traitement: want, Couches: []Couche{{Sorte: CoucheCouleur, Bitmap: 1, Transfo: transfoNeutre, Opacite: 1}}}
		g := &gltfMaterial{Extras: map[string]any{}}
		if err := (&couchesGLB{}).applique(&gltfDoc{}, &tamponGLB{}, g, c, map[uint32]Texture{1: {Image: img}}, nil); err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(g.Extras["couches"])
		var lu map[string]any
		if err := json.Unmarshal(raw, &lu); err != nil {
			t.Fatalf("export %s", raw)
		}
		got, ok := lu["traitement"]
		if want == "" && ok || want != "" && got != want {
			t.Fatalf("traitement %v (%v), attendu %q : %s", got, ok, want, raw)
		}
	}
}
