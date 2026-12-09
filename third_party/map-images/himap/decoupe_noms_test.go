package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the depth-only alpha clip read by name
// (decoupe.go decoupeParNoms), Streets' torn posters (mat_df7b57de, shader 4c8f46d6).

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"math"
	"testing"
)

// posterConstantes: a constants array with alpha_power, alpha_add, ac_threshold at bytes 192,
// 196, 200 (infinite-library poster-clip-dxil.md, $Globals register 12 x/y/z).
func posterConstantes(puissance, ajout, seuil float32) []byte {
	c := make([]byte, 208)
	for i, v := range []float32{puissance, ajout, seuil} {
		binary.LittleEndian.PutUint32(c[192+4*i:], math.Float32bits(v))
	}
	return c
}

var posterParams = ParametresShader{nomAlphaPuissance: 192, nomAlphaAjout: 196, nomSeuilDecoupe: 200}

func TestDecoupeParNoms(t *testing.T) {
	couches := &Couches{JeuUV: 2, Couches: []Couche{{Sorte: CoucheCouleur, Bitmap: 0xefec0123}}}
	d := decoupeParNoms(posterParams, posterConstantes(1, 0, 0.3), couches)
	if d == nil {
		t.Fatal("no cut for a shader that declares alpha_power, alpha_add and ac_threshold")
	}
	want := Decoupe{Bitmap: 0xefec0123, Echelle: [2]float32{1, 1}, Puissance: 1, Ajout: 0, Seuil: 0.3, AlphaSeul: true, Noms: true}
	if *d != want {
		t.Fatalf("cut %+v, want %+v", *d, want)
	}
	// A shader missing one of the three names, a gradient first layer, a threshold of 0: no cut.
	if decoupeParNoms(ParametresShader{nomAlphaPuissance: 192, nomAlphaAjout: 196}, posterConstantes(1, 0, 0.3), couches) != nil {
		t.Error("cut without ac_threshold")
	}
	degrade := &Couches{Couches: []Couche{{Sorte: CoucheDegrade, Bitmap: 0xefec0123}}}
	if decoupeParNoms(posterParams, posterConstantes(1, 0, 0.3), degrade) != nil {
		t.Error("cut on a gradient first layer")
	}
	if decoupeParNoms(posterParams, posterConstantes(1, 0, 0), couches) != nil {
		t.Error("cut with a threshold of 0, which cuts nothing")
	}
	if decoupeParNoms(posterParams, posterConstantes(1, 0, 0.3)[:200], couches) != nil {
		t.Error("cut read past the constants")
	}
}

// posterExport drives the real export path (materiauGLTF + appliqueImages, as EcritGLB) on an
// opaque one-layer material shaped like mat_df7b57de, cut or not.
func posterExport(t *testing.T, decoupe *Decoupe) (gltfMaterial, *ecrivainMateriaux) {
	t.Helper()
	const matID, bitmapID = uint32(0xdf7b57de), uint32(0xefec0123)
	// A torn-poster texel (alpha 0, a hole) beside a solid one: the hole's RGB must survive.
	couleur := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	copy(couleur.Pix, []uint8{200, 100, 50, 0, 90, 80, 70, 255})
	tex := Texture{Image: couleur}
	mat := Materiau{ID: matID, Shader: 0x4c8f46d6, Melange: MelangeOpaque, Decoupe: decoupe,
		Couches: &Couches{JeuUV: 2, Couches: []Couche{{Sorte: CoucheCouleur, Bitmap: bitmapID, Transfo: transfoNeutre, Teinte: [3]float32{1, 1, 1}, Opacite: 1}}}}
	m := &MaillageMonde{TexturesCouches: map[uint32]Texture{bitmapID: tex}, Masques: map[uint32]Texture{}}
	if decoupe != nil {
		m.Masques[bitmapID] = tex
	}
	g := materiauGLTF(matID, map[uint32]Materiau{matID: mat})
	e := &ecrivainMateriaux{doc: &gltfDoc{}, bin: &tamponGLB{}, m: m, rangs: map[matKey]int{}}
	e.appliqueImages(&g, mat, false)
	if e.err != nil {
		t.Fatalf("appliqueImages: %v", e.err)
	}
	if err := e.doc.ecritImagesDifferees(e.bin); err != nil {
		t.Fatalf("ecritImagesDifferees: %v", err)
	}
	return g, e
}

// TestEcritGLBPosterDecoupe: the poster goes out cut (MASK at ac_threshold), its first layer's
// color map a PNG with its alpha kept straight, and extras.decoupe carries the three clip values.
// The same material without the clip keeps its JPEG color map and stays opaque.
func TestEcritGLBPosterDecoupe(t *testing.T) {
	couches := &Couches{Couches: []Couche{{Sorte: CoucheCouleur, Bitmap: 0xefec0123}}}
	g, e := posterExport(t, decoupeParNoms(posterParams, posterConstantes(1, 0, 0.3), couches))
	if g.AlphaMode != "MASK" || g.AlphaCutoff == nil || *g.AlphaCutoff != 0.3 {
		t.Fatalf("alpha mode %s cutoff %v, want MASK at 0.3", g.AlphaMode, g.AlphaCutoff)
	}
	if g.Extras["decal"] != nil {
		t.Fatal("the poster took the decal path; the game draws it opaque")
	}
	js, _ := json.Marshal(g.Extras)
	var ex struct {
		Decoupe struct {
			Seuil, Puissance, Ajout *float32
		}
		Couches struct{ Couches []struct{ Texture int } }
	}
	if err := json.Unmarshal(js, &ex); err != nil {
		t.Fatal(err)
	}
	d := ex.Decoupe
	if d.Seuil == nil || *d.Seuil != 0.3 || d.Puissance == nil || *d.Puissance != 1 || d.Ajout == nil || *d.Ajout != 0 {
		t.Fatalf("extras.decoupe %s, want seuil 0.3, puissance 1, ajout 0", js)
	}
	if len(ex.Couches.Couches) != 1 || ex.Couches.Couches[0].Texture != g.PBR.BaseColorTexture.Index {
		t.Fatalf("layer 0 does not read the cut color map: %s", js)
	}
	img := e.doc.Images[e.doc.Textures[g.PBR.BaseColorTexture.Index].Source]
	if img.MimeType != mimePNG {
		t.Fatalf("cut color map mime %s, want PNG (JPEG drops the alpha)", img.MimeType)
	}
	vue := e.doc.BufferViews[img.BufferView]
	decoded, err := png.Decode(bytes.NewReader(e.bin.aLecture(vue.ByteOffset, vue.ByteLength)))
	if err != nil {
		t.Fatal(err)
	}
	for x, want := range []color.NRGBA{{200, 100, 50, 0}, {90, 80, 70, 255}} {
		if px := color.NRGBAModel.Convert(decoded.At(x, 0)).(color.NRGBA); px != want {
			t.Errorf("texel %d = %v, want %v (straight alpha kept)", x, px, want)
		}
	}

	// Without the clip: opaque, JPEG, no decoupe.
	g, e = posterExport(t, decoupeParNoms(ParametresShader{}, posterConstantes(1, 0, 0.3), couches))
	if g.AlphaMode != "OPAQUE" || g.Extras["decoupe"] != nil {
		t.Fatalf("uncut material: alpha mode %s, decoupe %v", g.AlphaMode, g.Extras["decoupe"])
	}
	if mime := e.doc.Images[e.doc.Textures[g.PBR.BaseColorTexture.Index].Source].MimeType; mime != mimeJPEG {
		t.Fatalf("uncut color map mime %s, want JPEG (unchanged)", mime)
	}
}

// TestAlphaTrancheDecoupe: the crossing is judged on a^power + add; at 1 and 0 it is alphaTranche.
func TestAlphaTrancheDecoupe(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	copy(img.Pix, []uint8{0, 0, 0, 0, 0, 0, 0, 255})
	if !alphaTrancheDecoupe(img, &Decoupe{Puissance: 1, Seuil: 0.3}) {
		t.Error("alpha 0 and 1 at 0.3: crossing missed")
	}
	// alpha_add 0.5 lifts the hole above 0.3: nothing is cut.
	if alphaTrancheDecoupe(img, &Decoupe{Puissance: 1, Ajout: 0.5, Seuil: 0.3}) {
		t.Error("add 0.5 at 0.3: no texel is below, yet a crossing was found")
	}
}
