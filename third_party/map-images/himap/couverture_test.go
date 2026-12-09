// LOCAL-CHANGE (infinite-theater-3d, onyx): a see-through layered film's coverage.
package himap

import (
	"image"
	"math"
	"testing"
)

// TestCouverture: Recharge's long hall pane film (f53539df: alpha blend, layers, `transparency`
// 1, a color map of mean alpha 0.01) covers 0.01 of the view and is written so; a wall's grime of
// the same family (alpha 0.7) covers 0.7; a material without `transparency` (Streets' wet asphalt
// 2bc7850d) or with an opaque blend covers fully and writes nothing.
func TestCouverture(t *testing.T) {
	un := float32(1)
	alphas := map[uint32]float64{0x71a919e8: 0.01, 0xfb884098: 0.7, 0x25f84530: 0.57}
	lit := func(b uint32) (float64, bool) { a, ok := alphas[b]; return a, ok }
	couche := func(b uint32) *Couches { return &Couches{Couches: []Couche{{Sorte: CoucheCouleur, Bitmap: b}}} }
	for _, c := range []struct {
		nom string
		m   Materiau
		ok  bool
		val float64
	}{
		{"film", Materiau{ID: 0xf53539df, Shader: 0xfbf6cba4, Melange: MelangeAlpha, Transparence: &un, Couches: couche(0x71a919e8)}, true, 0.01},
		{"grime", Materiau{ID: 0x8a7eb65f, Shader: 0xe06c6ff3, Melange: MelangeAlpha, Transparence: &un, Couches: couche(0xfb884098)}, true, 0.7},
		{"wet asphalt", Materiau{ID: 0x2bc7850d, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: couche(0x25f84530)}, false, 0},
		{"opaque blend", Materiau{ID: 1, Melange: MelangeOpaque, Transparence: &un, Couches: couche(0x71a919e8)}, false, 0},
	} {
		v, ok := c.m.Couverture(lit)
		if ok != c.ok || math.Abs(v-c.val) > 1e-6 {
			t.Errorf("%s: coverage %v %v, want %v %v", c.nom, v, ok, c.val, c.ok)
		}
	}
	// alphaMoyen reads the alpha channel; a one-channel format has none.
	im := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	im.Pix = []uint8{9, 9, 9, 0, 9, 9, 9, 255}
	if a, ok := alphaMoyen(Texture{Image: im}); !ok || math.Abs(a-0.5) > 1e-6 {
		t.Errorf("alphaMoyen %v %v", a, ok)
	}
	if _, ok := alphaMoyen(Texture{Image: im, Monocanal: true}); ok {
		t.Error("one-channel texture has an alpha")
	}

	// The GLB carries it: the film's material writes `couverture`, the asphalt's does not.
	tri := []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}
	m := &MaillageMonde{
		Materiaux: map[uint32]Materiau{
			0xf53539df: {ID: 0xf53539df, Shader: 0xfbf6cba4, Melange: MelangeAlpha, Transparence: &un, Couches: couche(0x71a919e8)},
			0x2bc7850d: {ID: 0x2bc7850d, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: couche(0x25f84530)},
		},
		TexturesCouches: map[uint32]Texture{0x71a919e8: {Image: alphaUni(3)}, 0x25f84530: {Image: alphaUni(145)}},
	}
	m.Structure = GroupeMaillage{Sommets: append(append([]float32{}, tri...), tri...),
		Indices: map[uint32][]uint32{0xf53539df: {0, 1, 2}, 0x2bc7850d: {3, 4, 5}}}
	doc, _, err := documentGLB(m, "test", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, g := range doc.Materials {
		c, has := g.Extras["couverture"]
		switch g.Name {
		case "mat_f53539df":
			if v, _ := c.(float32); !has || math.Abs(float64(v)-3.0/255) > 1e-4 || g.AlphaMode != "OPAQUE" {
				t.Errorf("film: couverture %v alpha %s", c, g.AlphaMode)
			}
		case "mat_2bc7850d":
			if has {
				t.Errorf("asphalt carries couverture %v", c)
			}
		}
	}
}

func alphaUni(a uint8) *image.NRGBA {
	im := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	for i := 0; i < len(im.Pix); i += 4 {
		im.Pix[i], im.Pix[i+1], im.Pix[i+2], im.Pix[i+3] = 128, 128, 128, a
	}
	return im
}
