package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the map's sheet decals (decal.go), ported from
// infinite-library e8d3c15's decal_test.go.

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"math"
	"testing"
)

func TestEstFeuilleDecal(t *testing.T) {
	famille := ParametresShader{paramDecalSheet: 0, paramDecalNormal: 8}
	coloree := ParametresShader{paramDecalSheet: 0, paramDecalNormal: 8,
		couleursDecal[0]: 16, couleursDecal[1]: 32, couleursDecal[2]: 48}
	if f, c := estFeuilleDecal(nil); f || c {
		t.Error("nil shader: family or color")
	}
	if f, c := estFeuilleDecal(ParametresShader{paramDecalSheet: 0}); f || c {
		t.Error("no normal: family or color")
	}
	if f, c := estFeuilleDecal(famille); !f || c {
		t.Errorf("family without color: %v %v", f, c)
	}
	if f, c := estFeuilleDecal(coloree); !f || !c {
		t.Errorf("colored family: %v %v", f, c)
	}
}

func TestDecalDuShader(t *testing.T) {
	constantes := make([]byte, 64)
	pose := func(o int, r, v, b float32) {
		binary.LittleEndian.PutUint32(constantes[o:], math.Float32bits(r))
		binary.LittleEndian.PutUint32(constantes[o+4:], math.Float32bits(v))
		binary.LittleEndian.PutUint32(constantes[o+8:], math.Float32bits(b))
	}
	pose(16, 1, 0, 0)
	pose(32, 0, 1, 0)
	pose(48, 0, 0, 1)
	pp := postprocessLu{textures: map[int]uint32{0: 0x1111, 8: 0x2222}, constantes: constantes}

	d := decalDuShader(ParametresShader{paramDecalSheet: 0, paramDecalNormal: 8}, pp)
	if d == nil || d.Coloree || d.Feuille != 0x1111 || d.Normale != 0x2222 {
		t.Fatalf("relief-only decal: %+v", d)
	}
	d = decalDuShader(ParametresShader{paramDecalSheet: 0, paramDecalNormal: 8,
		couleursDecal[0]: 16, couleursDecal[1]: 32, couleursDecal[2]: 48}, pp)
	if d == nil || !d.Coloree || d.Feuille != 0x1111 || d.Normale != 0x2222 ||
		d.Couleurs != [3][3]float32{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}} {
		t.Fatalf("colored decal: %+v", d)
	}
	if d := decalDuShader(ParametresShader{paramDecalSheet: 0}, pp); d != nil {
		t.Errorf("outside the family: %+v", d)
	}
}

func TestDecalPrint(t *testing.T) {
	couleurs := [3][3]float32{{1, 0.5, 0}, {0, 1, 0}, {0, 0, 1}}
	src := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	src.Pix[0], src.Pix[1], src.Pix[3] = 255, 200, 99 // red 1: color 0
	src.Pix[4], src.Pix[5], src.Pix[7] = 0, 150, 50   // red 0: color 2
	dst := decalPrint(src, couleurs)
	if dst.Pix[3] != 200 || dst.Pix[7] != 150 {
		t.Errorf("print alpha: %d %d", dst.Pix[3], dst.Pix[7])
	}
	for c, want := range []int{255, 188, 0} {
		if int(dst.Pix[c]) != want {
			t.Errorf("red 1, channel %d: %d, want %d", c, dst.Pix[c], want)
		}
		if int(dst.Pix[4+c]) != [3]int{0, 0, 255}[c] {
			t.Errorf("red 0, channel %d: %d", c, dst.Pix[4+c])
		}
	}
}

// TestMateriauDecal: a colored sheet decal is blended in glTF but writes blend mode 0 and is not
// glass; a relief-only one is left out; a decal of another family keeps the drawing it had.
func TestMateriauDecal(t *testing.T) {
	couleur := Materiau{Melange: melangeDecalOpaque, PasseTransparente: true, Decal: &Decal{Coloree: true, Feuille: 1}}
	if couleur.SansDessin() || couleur.Opaque() || couleur.melangeEcrit() != 0 || couleur.Vitre() {
		t.Errorf("colored: left out %v opaque %v written %d glass %v",
			couleur.SansDessin(), couleur.Opaque(), couleur.melangeEcrit(), couleur.Vitre())
	}
	relief := Materiau{Melange: melangeDecalAlpha, Decal: &Decal{}}
	if !relief.SansDessin() {
		t.Error("relief-only decal not left out")
	}
	// A decal of another family that carries no color of its own (the ambient-occlusion decals,
	// the grey slabs) is left out too; one with a color map keeps its drawing.
	sans := Materiau{Melange: melangeDecalAoAlpha}
	if !sans.SansDessin() {
		t.Error("unmapped decal not left out")
	}
	carte := Materiau{Melange: melangeDecalAlpha, Couches: &Couches{}}
	if carte.SansDessin() {
		t.Error("color-mapped decal left out")
	}
}

// TestDecalCouches (LOCAL-CHANGE (infinite-theater-3d, onyx)): a layered decal of the alpha-blended
// rank with a color layer (Streets' graffiti, 71736410) is drawn blended from its color map, writes
// blend mode 0 and is not glass; the opaque decal rank and a degrade-only layer keep their drawing.
func TestDecalCouches(t *testing.T) {
	couleur := []Couche{{Sorte: CoucheCouleur, Bitmap: 7}}
	graffiti := Materiau{ID: 0x71736410, Shader: 0xd898a5bd, Melange: melangeDecalAlpha, Couches: &Couches{Couches: couleur}}
	if !graffiti.decalCouches() || !graffiti.decalBlend() || graffiti.Opaque() || graffiti.melangeEcrit() != 0 || graffiti.Vitre() || graffiti.SansDessin() {
		t.Errorf("graffiti: couches %v opaque %v written %d glass %v left out %v",
			graffiti.decalCouches(), graffiti.Opaque(), graffiti.melangeEcrit(), graffiti.Vitre(), graffiti.SansDessin())
	}
	for _, m := range []Materiau{
		{Melange: melangeDecalOpaque, Couches: &Couches{Couches: couleur}},
		{Melange: melangeDecalAlpha, Couches: &Couches{Couches: []Couche{{Sorte: CoucheDegrade, Bitmap: 7}}}},
		{Melange: melangeDecalAlpha, Couches: &Couches{Couches: []Couche{{Sorte: CoucheCouleur}}}},
		{Melange: MelangeOpaque, Couches: &Couches{Couches: couleur}},
	} {
		if m.decalCouches() || !m.Opaque() {
			t.Errorf("mode %d %v: couches %v opaque %v", m.Melange, m.Couches.Couches, m.decalCouches(), m.Opaque())
		}
	}
	// A stencil decal (Recharge's AXYS logo, 678c4f0a, shader c0b84a6a) with a color layer stays on
	// the stencil path: the print path would drop its tint.
	logo := Materiau{ID: 0x678c4f0a, Shader: 0xc0b84a6a, Melange: melangeDecalAlpha, Couches: &Couches{Couches: couleur},
		Pochoir: &Pochoir{}}
	if logo.decalCouches() || logo.decalBlend() {
		t.Errorf("stencil logo taken as a layered decal: couches %v blend %v", logo.decalCouches(), logo.decalBlend())
	}
}

// TestEcritGLBDecalCouchesAlpha (LOCAL-CHANGE (infinite-theater-3d, onyx)): regression test for the
// 05412e56 fix. Drives the real export path (materiauGLTF + ecrivainMateriaux.appliqueImages, the
// same code glb.go's EcritGLB calls) on a DecalAlphaBlend layered decal shaped exactly like Streets'
// graffiti (material 0x71736410, shader 0xd898a5bd, decal.go's own doc comment and
// infinite-library's decal-alpha-dxil.md). Before 05412e56 this drew opaque and the color map went
// out as JPEG, which drops alpha and premultiplies clear texels to black; this test fails on either
// regression:
//   - the material is routed as extras.decal (not the opaque layered path);
//   - its base color factor carries the layer's tint and opacity;
//   - its color map is written as PNG (not JPEG), with the source alpha preserved exactly, straight
//     (not premultiplied): a half-alpha texel must decode back to its own RGB, not an RGB darkened
//     toward black.
func TestEcritGLBDecalCouchesAlpha(t *testing.T) {
	const matID, bitmapID = uint32(0x71736410), uint32(0xC0107)
	// A 1x1 "graffiti" color map: mid-grey at half alpha. If alpha were dropped (JPEG) or the pixel
	// were premultiplied by it, this would decode as black or full-alpha grey instead.
	couleur := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	copy(couleur.Pix, []uint8{180, 160, 140, 128})

	mat := Materiau{
		ID: matID, Shader: 0xd898a5bd, Melange: melangeDecalAlpha,
		Couches: &Couches{JeuUV: jeuUVDiffus, Couches: []Couche{
			{Sorte: CoucheCouleur, Bitmap: bitmapID, Teinte: [3]float32{1, 0.2, 0.4}, Opacite: 0.75},
		}},
	}
	table := map[uint32]Materiau{matID: mat}
	m := &MaillageMonde{TexturesCouches: map[uint32]Texture{bitmapID: {Image: couleur}}}

	g := materiauGLTF(matID, table)
	e := &ecrivainMateriaux{doc: &gltfDoc{}, bin: &tamponGLB{}, m: m, rangs: map[matKey]int{}}
	e.appliqueImages(&g, mat, false)
	if e.err != nil {
		t.Fatalf("appliqueImages: %v", e.err)
	}

	// Routed as a blended decal, not the opaque layered path.
	if g.Extras["decal"] != true {
		t.Fatalf("extras.decal = %v, want true", g.Extras["decal"])
	}
	if _, ok := g.Extras["couches"]; ok {
		t.Fatalf("extras.couches set: %+v (should take the decal path, not the opaque layered one)", g.Extras["couches"])
	}
	if g.PBR.BaseColorTexture == nil {
		t.Fatal("no base color texture written")
	}
	wantFactor := [4]float32{1, 0.2, 0.4, 0.75}
	if g.PBR.BaseColorFactor != wantFactor {
		t.Fatalf("base color factor %v, want %v (layer tint x opacity)", g.PBR.BaseColorFactor, wantFactor)
	}

	texIdx := g.PBR.BaseColorTexture.Index
	imgIdx := e.doc.Textures[texIdx].Source
	if mime := e.doc.Images[imgIdx].MimeType; mime != mimePNG {
		t.Fatalf("decal color map mime = %s, want %s (JPEG drops/premultiplies alpha)", mime, mimePNG)
	}

	if err := e.doc.ecritImagesDifferees(e.bin); err != nil {
		t.Fatalf("ecritImagesDifferees: %v", err)
	}
	vue := e.doc.BufferViews[e.doc.Images[imgIdx].BufferView]
	raw := e.bin.aLecture(vue.ByteOffset, vue.ByteLength)
	decoded, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("decal color map is not a valid PNG: %v", err)
	}
	// color.Color.RGBA() always returns alpha-premultiplied values per the stdlib interface
	// contract; convert back to straight NRGBA to check the stored (non-premultiplied) bytes.
	px := color.NRGBAModel.Convert(decoded.At(0, 0)).(color.NRGBA)
	got := [4]uint32{uint32(px.R), uint32(px.G), uint32(px.B), uint32(px.A)}
	want := [4]uint32{180, 160, 140, 128}
	if got != want {
		t.Fatalf("decal color map pixel = %v, want %v (straight, non-premultiplied alpha kept exactly)", got, want)
	}
}

// TestRetireSansDessin: the relief-only decal's triangles leave every group; the others stay.
func TestRetireSansDessin(t *testing.T) {
	m := &MaillageMonde{Materiaux: map[uint32]Materiau{
		1: {Melange: melangeDecalAlpha, Decal: &Decal{}},
		2: {Melange: MelangeOpaque},
	}}
	m.Structure.Indices = map[uint32][]uint32{1: {0, 1, 2}, 2: {0, 1, 2}}
	m.Decor.Indices = map[uint32][]uint32{1: {0, 1, 2}}
	m.retireSansDessin()
	if _, ok := m.Structure.Indices[1]; ok || len(m.Structure.Indices[2]) != 3 {
		t.Errorf("structure: %v", m.Structure.Indices)
	}
	if m.Decor.Triangles() != 0 {
		t.Errorf("decor: %v", m.Decor.Indices)
	}
}
