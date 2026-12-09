// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-30.
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"math"
	"testing"
)

// TestCielsDuBloc — the skies block's records: the object's GlobalID (an empty reference reads
// 0), the u16 name, the sky name and the flags, at Live Fire's measured offsets.
func TestCielsDuBloc(t *testing.T) {
	bloc := make([]byte, 2*levlStrideCiel)
	put := func(k int, objet uint32, nom uint16, nomCiel, actif uint32) {
		o := k * levlStrideCiel
		binary.LittleEndian.PutUint32(bloc[o+levlCielOffObjet+refOffGlobalID:], objet)
		binary.LittleEndian.PutUint16(bloc[o+levlCielOffNom:], nom)
		binary.LittleEndian.PutUint32(bloc[o+levlCielOffNomCiel:], nomCiel)
		binary.LittleEndian.PutUint32(bloc[o+levlCielOffActif:], actif)
	}
	put(0, 0xe64f24b8, 104, 0x3aaa0635, 0)
	put(1, 0xFFFFFFFF, 7, 1, 2)
	got := cielsDuBloc(bloc, 2)
	want := []CielNiveau{{Objet: 0xe64f24b8, Nom: 104, NomCiel: 0x3aaa0635}, {Objet: 0, Nom: 7, NomCiel: 1, Actif: 2}}
	if len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("cielsDuBloc = %+v, want %+v", got, want)
	}
	if n := len(cielsDuBloc(bloc[:levlStrideCiel+3], 2)); n != 1 {
		t.Fatalf("short block: %d records, want 1", n)
	}
}

// constantesDe builds a constant buffer from (byte offset, float values) runs.
func constantesDe(taille int, runs map[int][]float32) []byte {
	b := make([]byte, taille)
	for o, vs := range runs {
		for i, v := range vs {
			binary.LittleEndian.PutUint32(b[o+4*i:], math.Float32bits(v))
		}
	}
	return b
}

// Live Fire's three dome materials, their constant buffers as measured (Library TestZZSkyDomeMats,
// sky-radiance.md section 3).
var (
	constantesPanorama = constantesDe(240, map[int][]float32{
		0: {1, 1, 1}, 32: {1, 1, 0.42, 0.04}, 48: {0}, 52: {1, 1, 1}, 80: {1, 1, 0.42, 0.04},
		96: {15, 1, 1}, 144: {-0.005, 0.001, 0.003}, 160: {1, 1, 1}, 176: {1, 1, 1, 1}, 192: {1, 1, 1, 0}, 208: {1},
	})
	constantesNuages = constantesDe(240, map[int][]float32{
		0: {0.6795426, 0.822786, 1}, 32: {0.75, 0.75, -0.08, -0.04}, 48: {0.42207792}, 80: {1, 1},
		96: {1, 1, 1}, 144: {0.01, 0.01, 0.005}, 160: {1, 1, 1}, 176: {1, 1, 1, 1}, 192: {1, 1, 1, 0}, 208: {1},
	})
	constantesBase = constantesDe(224, map[int][]float32{
		0: {1, 1, 1}, 32: {1, 1, 0.15, 0}, 48: {1.3}, 128: {0.01, 0.01, 0.005}, 144: {1, 1, 1},
		160: {1, 1, 1, 1}, 176: {1, 1, 1, 0},
	})
)

// TestConstantesCielLiveFire — each dome shader's layout reads Live Fire's values back, and the
// texture terms that count are the panorama's emissive map and the base's and clouds' color maps.
func TestConstantesCielLiveFire(t *testing.T) {
	p, ok := constantesCiel(shaderCielForward, constantesPanorama)
	if !ok || !p.Emissif || p.IntensiteEmissive != 15 || p.IntensiteCouleur != 0 || p.Transparence != 1 ||
		p.TransfoEmissive != (Transfo{Echelle: [2]float32{1, 1}, Decalage: [2]float32{0.42, 0.04}}) ||
		p.CouleurEmissive != [3]float32{1, 1, 1} || p.IntensiteCiel != 1 || p.AlphaSommet != 1 || p.FonduProfondeur != 1 {
		t.Fatalf("panorama = %+v (ok %v)", p, ok)
	}
	if p.couleurUtile() || !p.emissifUtile() {
		t.Fatalf("panorama terms: color %v emissive %v, want false true", p.couleurUtile(), p.emissifUtile())
	}
	n, _ := constantesCiel(shaderCielForward, constantesNuages)
	if n.IntensiteCouleur != 0.42207792 || n.TeinteCouleur != [3]float32{0.6795426, 0.822786, 1} ||
		n.TransfoCouleur != (Transfo{Echelle: [2]float32{0.75, 0.75}, Decalage: [2]float32{-0.08, -0.04}}) {
		t.Fatalf("clouds = %+v", n)
	}
	if !n.couleurUtile() || n.emissifUtile() {
		t.Fatalf("cloud terms: color %v emissive %v, want true false", n.couleurUtile(), n.emissifUtile())
	}
	b, _ := constantesCiel(shaderCielBase, constantesBase)
	if b.Emissif || b.IntensiteCouleur != 1.3 || b.Distorsion != [3]float32{0.01, 0.01, 0.005} ||
		b.CouleurSoleil != [3]float32{1, 1, 1} || b.CouleurCielZ != [3]float32{1, 1, 1} || b.IntensiteCiel != 1 ||
		b.IntensiteTeinteStatique != 0 || b.Transparence != 1 || b.TransfoCouleur.Decalage != [2]float32{0.15, 0} {
		t.Fatalf("base = %+v", b)
	}
	if _, ok := constantesCiel(0x12345678, constantesBase); ok {
		t.Fatal("an undecoded shader read as a dome shader")
	}
}

// TestConstantesCielCanevas — the Forge canvas dome ed4c515b (Outlook, fo13_frost): its
// materials' constant buffers as `libtool material <id> -shader` prints them (Library
// sky-radiance.md section 6) read back through the 447c2d42, f5009b1f and 25774c59 layouts.
func TestConstantesCielCanevas(t *testing.T) {
	decale := constantesDe(228, map[int][]float32{ // bec89bee
		0: {1, 1, 1}, 32: {8, 8, 0, 0}, 48: {5, 1, 1, 1}, 80: {8, 8, 0, 0}, 96: {0.86274517, 1},
		112: {1, 1, 0, 0}, 128: {0.01, 0.01, 0.005}, 144: {1, 1, 1}, 160: {1, 1, 1, 1}, 176: {1, 1, 1, 0},
	})
	k, ok := constantesCiel(shaderCielDecale, decale)
	if !ok || !k.Emissif || !k.Decale || k.Surface || k.IntensiteCouleur != 5 || k.CouleurEmissive != [3]float32{1, 1, 1} ||
		k.IntensiteEmissive != 0.86274517 || k.Transparence != 1 || k.TransfoCouleur.Echelle != [2]float32{8, 8} ||
		k.VitesseDecalage != [2]float32{0.01, 0.01} || k.IntensiteDecalage != 0.005 || k.IntensiteCiel != 1 ||
		k.CouleurCielZ != [3]float32{1, 1, 1} || k.IntensiteTeinteStatique != 0 || k.Distorsion != [3]float32{} {
		t.Fatalf("447c2d42 = %+v (ok %v)", k, ok)
	}
	if !k.couleurUtile() || !k.emissifUtile() {
		t.Fatal("447c2d42: both maps count")
	}
	nebuleux := constantesDe(228, map[int][]float32{ // ecd72dbd
		0: {1, 1, 1}, 32: {1, 1, 0, 0}, 48: {1}, 80: {1, 1, 0, 0}, 96: {1},
		112: {1, 1, 0, 0}, 128: {0.01, 0.01, 0.005}, 144: {1, 1, 1}, 160: {1, 1, 1, 1}, 176: {1, 1, 1, 0},
	})
	n, _ := constantesCiel(shaderCielNebuleux, nebuleux)
	if n.Transparence != 1 || !n.Decale || n.emissifUtile() || !n.couleurUtile() {
		t.Fatalf("f5009b1f = %+v", n)
	}
	surface := constantesDe(132, map[int][]float32{ // d45404c1
		16: {1, 1, 0, 0}, 32: {1, 1, 1, 5}, 48: {5.5}, 64: {1, 1, 0, 0}, 80: {0, 0, 0, 1},
	})
	s, _ := constantesCiel(shaderCielSurface, surface)
	if !s.Surface || s.Decale || s.IntensiteCouleur != 5 || s.TeinteCouleur != [3]float32{1, 1, 1} ||
		s.MultiplicateurLumiere != 5.5 || s.IntensiteEmissive != 1 || s.CouleurEmissive != [3]float32{} ||
		s.CouleurCielZ != [3]float32{} || s.IntensiteCiel != 0 || s.Transparence != 1 {
		t.Fatalf("25774c59 = %+v", s)
	}
	if !s.couleurUtile() || s.emissifUtile() {
		t.Fatal("25774c59 on Outlook: albedo counts, self-illumination (si_color 0) does not")
	}
}

// TestOrdreCiels — Vacancy's structures both name sky 1, so the canvas dome goes first; a map
// whose references are absent or out of range keeps the block order.
func TestOrdreCiels(t *testing.T) {
	ciels := []CielNiveau{{Objet: 0x7d3efa01}, {Objet: 0x9551b52d}}
	if o := ordreCiels(ciels, []int{1, 1}); len(o) != 2 || o[0].Objet != 0x9551b52d || o[1].Objet != 0x7d3efa01 {
		t.Fatalf("vacancy order = %+v", o)
	}
	if o := ordreCiels(ciels, nil); o[0].Objet != 0x7d3efa01 || len(o) != 2 {
		t.Fatalf("no references = %+v", o)
	}
	if o := ordreCiels(ciels, []int{5, -1}); o[0].Objet != 0x7d3efa01 || len(o) != 2 {
		t.Fatalf("out of range = %+v", o)
	}
}

// TestConstantesCielStreets — Streets' unlit dome layers (`libtool material 8011a072` and
// `8a77d839`, sgh_streets) read back through the 4bd132c5 and a9122e06 layouts.
func TestConstantesCielStreets(t *testing.T) {
	alpha := constantesDe(132, map[int][]float32{ // 8011a072
		16: {1, 1, 0, 0}, 32: {0, 0, 0, 1}, 48: {5.5}, 64: {1, 1, 0, 0}, 80: {0.45078585, 0.8307701, 1, 0.5}, 96: {0, 0, 0},
	})
	a, ok := constantesCiel(shaderCielSurfaceAlpha, alpha)
	if !ok || !a.Surface || a.MultiplicateurLumiere != 5.5 || a.IntensiteEmissive != 0.5 || a.CouleurEmissive[1] != 0.8307701 ||
		a.AlphaSommet != 0 || a.FonduProfondeur != 0 || a.Transparence != 1 {
		t.Fatalf("4bd132c5 = %+v", a)
	}
	if a.couleurUtile() || !a.emissifUtile() {
		t.Fatal("8011a072: albedo_tint 0 does not count, the self-illumination does (and needs C.a)")
	}
	fondu := constantesDe(148, map[int][]float32{ // 8a77d839
		16: {2, 2, 0, 0}, 32: {0, 0, 0, 0.1}, 48: {5.5}, 64: {0.9313726, 0.9313726, 0.22576964, 0.72549033}, 96: {0, 0, 0, 50},
	})
	f, ok := constantesCiel(shaderCielSurfaceFondu, fondu)
	if !ok || !f.Surface || f.FonduProfondeur != 50 || f.IntensiteCouleur != 0.1 || f.TransfoCouleur.Echelle != [2]float32{2, 2} {
		t.Fatalf("a9122e06 = %+v", f)
	}
	if f.couleurUtile() || f.emissifUtile() {
		t.Fatal("8a77d839: albedo_tint 0 and si_color 0, nothing it draws counts")
	}
}

// TestConstantesCielAquarius — Aquarius' opaque dome material f7ba1d1f (`libtool material
// f7ba1d1f`, ctf_aquarius) read back through the 52c377d3 layout.
func TestConstantesCielAquarius(t *testing.T) {
	b := constantesDe(228, map[int][]float32{
		0: {1, 1, 1}, 32: {2, 2, 0, 0}, 48: {0.5, 0, 0, 0}, 80: {1, 1, 0, 0}, 96: {1, 1},
		112: {0.25, 0.25, 0, 0}, 128: {0.01, 0.01, 0.015}, 144: {0, 0, 0}, 160: {1, 1, 1, 0.08823538},
		176: {1, 1, 1, 0.90909094},
	})
	k, ok := constantesCiel(shaderCielBaseDecale, b)
	if !ok || !k.Emissif || !k.Decale || k.Surface || k.IntensiteCouleur != 0.5 || k.IntensiteEmissive != 1 ||
		k.IntensiteDecalage != 0.015 || k.TransfoDecalage.Echelle != [2]float32{0.25, 0.25} ||
		k.IntensiteCiel != 0.08823538 || k.IntensiteTeinteStatique != 0.90909094 || k.CouleurSoleil != [3]float32{} {
		t.Fatalf("52c377d3 = %+v", k)
	}
	if !k.couleurUtile() || k.emissifUtile() {
		t.Fatal("f7ba1d1f: the color map counts, the emissive map (emissive_color 0) does not")
	}
}

// TestRGB9E5 — the shared-exponent packing: 1.0 is the reference word 0x84020100, a sky value
// keeps its leading channel within half a step of 2^-9, and zero, negatives, NaN and overflow land
// where the format says.
func TestRGB9E5(t *testing.T) {
	if p := rgb9e5(1, 1, 1); p != 0x84020100 {
		t.Fatalf("rgb9e5(1,1,1) = %#x, want 0x84020100", p)
	}
	for _, c := range [][3]float32{{0.29, 0.51, 1.08}, {14.9, 15, 15}, {6, 6.5, 7.8}, {0.001, 0, 0.002}, {34272, 1, 0.5}} {
		got := rgb9e5Valeur(rgb9e5(c[0], c[1], c[2]))
		mx := float64(max(c[0], c[1], c[2]))
		pas := math.Exp2(math.Floor(math.Log2(mx)) + 1 - 9)
		for k := range 3 {
			if d := math.Abs(got[k] - float64(c[k])); d > pas/2*1.0001 {
				t.Errorf("rgb9e5(%v)[%d] = %g, off by %g > %g", c, k, got[k], d, pas/2)
			}
		}
	}
	if p := rgb9e5(0, -1, float32(math.NaN())); rgb9e5Valeur(p) != [3]float64{0, 0, 0} {
		t.Fatalf("zero, negative, NaN = %v", rgb9e5Valeur(p))
	}
	if v := rgb9e5Valeur(rgb9e5(1e9, 0, 0)); v[0] != 65408 {
		t.Fatalf("overflow = %v, want 65408", v[0])
	}
}

// TestRgb9e5Niveaux — a 4 x 2 face packs three levels (4 x 2, 2 x 1, 1 x 1), level 0 first, the
// last the face's mean; the peak is level 0's largest RGB value.
func TestRgb9e5Niveaux(t *testing.T) {
	f := &FaceLineaire{W: 4, H: 2, Pix: make([]float32, 4*2*4)}
	for i := 0; i < 8; i++ {
		f.Pix[i*4], f.Pix[i*4+1], f.Pix[i*4+2], f.Pix[i*4+3] = float32(i), 1, 2, 1
	}
	data, n, peak := rgb9e5Niveaux(f)
	if n != 3 || len(data) != (8+2+1)*4 || peak != 7 {
		t.Fatalf("levels %d, %d bytes, peak %g; want 3, 44, 7", n, len(data), peak)
	}
	if v := rgb9e5Valeur(binary.LittleEndian.Uint32(data[4*3:])); v[0] != 3 {
		t.Fatalf("level 0 texel 3 red = %g, want 3", v[0])
	}
	if v := rgb9e5Valeur(binary.LittleEndian.Uint32(data[40:])); math.Abs(v[0]-3.5) > 1e-2 || v[2] != 2 {
		t.Fatalf("1x1 level = %v, want red 3.5 (the mean), blue 2", v)
	}
}

// domeTest: two meshes, the second's part ranks reversed, three materials.
func domeTest() ([]*Mesh, []uint32) {
	a := &Mesh{
		Vertices:  [][3]float64{{1, 2, 3}, {4, 5, 6}, {7, 8, 9}, {0, 0, 1}},
		Triangles: [][3]int{{0, 1, 2}, {1, 2, 3}},
		Parts:     []PartMaillage{{Materiau: 0, Debut: 0, Compte: 1}, {Materiau: 1, Debut: 1, Compte: 1}},
	}
	a.UV[0] = [][2]float32{{0, 0}, {1, 0}, {0, 1}, {1, 1}}
	b := &Mesh{
		Vertices:  [][3]float64{{0, 0, 0}, {1, 0, 0}, {0, 1, 0}},
		Triangles: [][3]int{{0, 1, 2}},
		Parts:     []PartMaillage{{Materiau: 2, Debut: 0, Compte: 1}},
	}
	return []*Mesh{a, b}, []uint32{0x1ab64509, 0x5e78b99a, 0x72db3b40}
}

// TestCielDeMaillages — the meshes join into one soup (the second's indices offset by the first's
// vertex count, its missing uv set as zeros) and split by material rank.
func TestCielDeMaillages(t *testing.T) {
	meshes, mats := domeTest()
	c := cielDeMaillages(meshes, mats)
	if c == nil || len(c.Sommets) != 7*3 || len(c.UV) != 7*2 || len(c.Parts) != 3 {
		t.Fatalf("dome = %+v", c)
	}
	want := [][]uint32{{0, 1, 2}, {1, 2, 3}, {4, 5, 6}}
	for i, p := range c.Parts {
		if p.Materiau != mats[i] || !slicesEgaux(p.Indices, want[i]) || p.Melange != melangeInconnuBrut {
			t.Errorf("part %d = %+v, want material %08x indices %v", i, p, mats[i], want[i])
		}
	}
	if c.UV[6] != 1 || c.UV[8] != 0 {
		t.Errorf("uv = %v", c.UV)
	}
	if cielDeMaillages(nil, mats) != nil {
		t.Error("no mesh: a dome")
	}
}

func slicesEgaux(a, b []uint32) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// TestCielObjetGLB — the GLB publishes `levelupSkyDome`: positions in glTF axes, the uv and
// per-part index accessors, the constants by their shader names, the HDR texture as RGB9E5 levels
// in its own view and the 8-bit one as a glTF texture.
func TestCielObjetGLB(t *testing.T) {
	meshes, mats := domeTest()
	c := cielDeMaillages(meshes, mats)
	c.Objet = 0xe64f24b8
	pano, _ := constantesCiel(shaderCielForward, constantesPanorama)
	nuages, _ := constantesCiel(shaderCielForward, constantesNuages)
	c.Parts[0].Shader, c.Parts[0].Melange, c.Parts[0].Constantes, c.Parts[0].CarteEmissive = shaderCielForward, 3, &pano, 0x31d02b31
	c.Parts[1].Shader, c.Parts[1].Melange, c.Parts[1].Constantes, c.Parts[1].CarteCouleur = shaderCielForward, 3, &nuages, 0x831dfe10
	c.Parts[2].Shader, c.Parts[2].Melange = 0xdeadbeef, 0 // an undecoded shader: geometry only
	f := &FaceLineaire{W: 2, H: 2, Pix: []float32{1, 1, 1, 1, 15, 15, 15, 1, 0.5, 1, 2, 1, 0, 0, 0, 1}}
	data, n, peak := rgb9e5Niveaux(f)
	c.Textures[0x31d02b31] = &TextureCiel{Bitmap: 0x31d02b31, HDR: true, Largeur: 2, Hauteur: 2, Niveaux: n, RGB9E5: data, Max: peak}
	c.Textures[0x831dfe10] = &TextureCiel{Bitmap: 0x831dfe10, Largeur: 1, Hauteur: 1, Image: image.NewNRGBA(image.Rect(0, 0, 1, 1)), SRGB: true}

	var buf bytes.Buffer
	if err := EcritGLBCiel(&buf, &MaillageMonde{SansStructure: true, CielObjet: c}, "test", nil, nil); err != nil {
		t.Fatal(err)
	}
	raw := buf.Bytes()
	var doc struct {
		Scenes []struct {
			Extras map[string]json.RawMessage `json:"extras"`
		} `json:"scenes"`
		Accessors []struct {
			BufferView    int       `json:"bufferView"`
			ComponentType int       `json:"componentType"`
			Count         int       `json:"count"`
			Type          string    `json:"type"`
			Min           []float32 `json:"min"`
		} `json:"accessors"`
		BufferViews []struct {
			ByteOffset int `json:"byteOffset"`
			ByteLength int `json:"byteLength"`
		} `json:"bufferViews"`
		Textures []any `json:"textures"`
	}
	if err := json.Unmarshal(glbJSONChunk(t, raw), &doc); err != nil {
		t.Fatal(err)
	}
	var dome struct {
		Object   string `json:"object"`
		Frame    string `json:"frame"`
		Position int    `json:"position"`
		UV       int    `json:"uv"`
		Parts    []struct {
			Material    string         `json:"material"`
			Shader      string         `json:"shader"`
			Blend       int            `json:"blend"`
			Indices     int            `json:"indices"`
			ColorMap    string         `json:"colorMap"`
			EmissiveMap string         `json:"emissiveMap"`
			Constants   map[string]any `json:"constants"`
		} `json:"parts"`
		Textures map[string]map[string]any `json:"textures"`
	}
	if err := json.Unmarshal(doc.Scenes[0].Extras[CleCielObjetGLB], &dome); err != nil {
		t.Fatalf("scene extras %s: %v", CleCielObjetGLB, err)
	}
	if dome.Object != "e64f24b8" || dome.Frame != "local" || len(dome.Parts) != 3 {
		t.Fatalf("dome = %+v", dome)
	}
	bin := glbBinChunk(t, raw)
	vue := func(acc int) []byte {
		v := doc.BufferViews[doc.Accessors[acc].BufferView]
		return bin[v.ByteOffset : v.ByteOffset+v.ByteLength]
	}
	pos := doc.Accessors[dome.Position]
	if pos.Count != 7 || pos.Type != "VEC3" || pos.ComponentType != glComponentF32 {
		t.Fatalf("position accessor = %+v", pos)
	}
	p := vue(dome.Position)
	first := [3]float32{
		math.Float32frombits(binary.LittleEndian.Uint32(p)),
		math.Float32frombits(binary.LittleEndian.Uint32(p[4:])),
		math.Float32frombits(binary.LittleEndian.Uint32(p[8:])),
	}
	if first != [3]float32{1, 3, -2} {
		t.Fatalf("first vertex = %v, want Halo (1, 2, 3) as glTF (1, 3, -2)", first)
	}
	if a := doc.Accessors[dome.UV]; a.Count != 7 || a.Type != "VEC2" {
		t.Fatalf("uv accessor = %+v", a)
	}
	ix := vue(dome.Parts[2].Indices)
	if doc.Accessors[dome.Parts[2].Indices].ComponentType != glComponentU32 || binary.LittleEndian.Uint32(ix[8:]) != 6 {
		t.Fatalf("part 2 indices = %v", ix)
	}
	p0 := dome.Parts[0]
	if p0.Material != "1ab64509" || p0.Shader != "c0146c52" || p0.Blend != 3 || p0.EmissiveMap != "31d02b31" || p0.ColorMap != "" ||
		p0.Constants["emissiveIntensity"] != float64(15) || p0.Constants["transparency"] != float64(1) {
		t.Fatalf("panorama part = %+v", p0)
	}
	if tr, _ := p0.Constants["emissiveMapTransform"].([]any); len(tr) != 4 || tr[2] != 0.42 {
		t.Fatalf("panorama transform = %v", p0.Constants["emissiveMapTransform"])
	}
	if dome.Parts[1].ColorMap != "831dfe10" || dome.Parts[1].Constants["colorMapIntensity"] == nil {
		t.Fatalf("cloud part = %+v", dome.Parts[1])
	}
	if dome.Parts[2].Constants != nil || dome.Parts[2].Blend != 0 {
		t.Fatalf("undecoded part = %+v", dome.Parts[2])
	}
	hdr := dome.Textures["31d02b31"]
	if hdr["format"] != "rgb9e5" || hdr["width"] != float64(2) || hdr["levels"] != float64(2) || hdr["max"] != float64(15) {
		t.Fatalf("panorama texture = %v", hdr)
	}
	v := doc.BufferViews[int(hdr["bufferView"].(float64))]
	if v.ByteLength != (4+1)*4 {
		t.Fatalf("panorama view = %d bytes, want 20", v.ByteLength)
	}
	if got := rgb9e5Valeur(binary.LittleEndian.Uint32(bin[v.ByteOffset+4:])); got != [3]float64{15, 15, 15} {
		t.Fatalf("panorama texel 1 = %v, want 15", got)
	}
	ldr := dome.Textures["831dfe10"]
	if ti, ok := ldr["texture"].(float64); !ok || int(ti) >= len(doc.Textures) || ldr["srgb"] != true {
		t.Fatalf("cloud texture = %v", ldr)
	}
}

// TestCielObjetAbsent — no sky object, no `levelupSkyDome` key.
func TestCielObjetAbsent(t *testing.T) {
	if extrasCielObjet(&gltfDoc{}, &tamponGLB{}, nil) != nil {
		t.Fatal("nil dome published")
	}
	if extrasCielObjet(&gltfDoc{}, &tamponGLB{}, &CielObjet{}) != nil {
		t.Fatal("empty dome published")
	}
}
