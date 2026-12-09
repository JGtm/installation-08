package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"math"
	"testing"
)

// racineAvecCouleurCiel fabrique un bloc racine dwsg synthetique (taille minimale) portant la
// couleur de ciel donnee a dwsgOffCouleurCiel.
func racineAvecCouleurCiel(c [3]float32) []byte {
	b := make([]byte, dwsgOffCouleurCiel+12)
	for k, v := range c {
		binary.LittleEndian.PutUint32(b[dwsgOffCouleurCiel+4*k:], math.Float32bits(v))
	}
	return b
}

func TestCouleurCielRacine(t *testing.T) {
	if c := couleurCielRacine(racineAvecCouleurCiel([3]float32{0.956, 0.831, 0.706})); c == nil {
		t.Fatal("couleur non nulle rendue nil")
	} else if math.Abs(c[0]-0.956) > 1e-6 || math.Abs(c[1]-0.831) > 1e-6 || math.Abs(c[2]-0.706) > 1e-6 {
		t.Fatalf("couleur : %v", *c)
	}
	if c := couleurCielRacine(racineAvecCouleurCiel([3]float32{0, 0, 0})); c != nil {
		t.Fatalf("couleur nulle (canevas Forge vierge) rendue non nil : %v", *c)
	}
	if c := couleurCielRacine(make([]byte, dwsgOffCouleurCiel+11)); c != nil {
		t.Fatalf("racine tronquee rendue non nil : %v", *c)
	}
}

func TestCielExport(t *testing.T) {
	m := &MaillageMonde{Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}}}
	var b bytes.Buffer
	if err := EcritGLBCiel(&b, m, "test", nil, &Ciel{Masque: image.NewGray(image.Rect(0, 0, 2, 2))}); err != nil {
		t.Fatal(err)
	}
	doc, _, err := ouvreGLB(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	scene := doc["scenes"].([]any)[0].(map[string]any)
	extras := scene["extras"].(map[string]any)
	ciel := extras["ciel"].(map[string]any)
	if _, ok := ciel["cloudTexture"]; !ok {
		t.Fatal("masque absent")
	}
	if len(doc["images"].([]any)) != 1 {
		t.Fatal("image absente")
	}
}

func TestCielIntensiteNulle(t *testing.T) {
	m := &MaillageMonde{Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}}}
	zero := 0.0
	var b bytes.Buffer
	if err := EcritGLBCiel(&b, m, "test", nil, &Ciel{IntensiteSoleil: &zero}); err != nil {
		t.Fatal(err)
	}
	doc, _, err := ouvreGLB(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	c := doc["scenes"].([]any)[0].(map[string]any)["extras"].(map[string]any)["ciel"].(map[string]any)
	if c["sunIntensity"].(json.Number).String() != "0" {
		t.Fatalf("intensite : %v", c)
	}
}

// TestCielCouleurExport : la couleur de ciel sort dans scenes[0].extras.ciel.color ; absente
// quand CouleurCiel est nil (canevas Forge vierge).
func TestCielCouleurExport(t *testing.T) {
	m := &MaillageMonde{Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}}}
	couleur := [3]float64{0.956, 0.831, 0.706}
	var b bytes.Buffer
	if err := EcritGLBCiel(&b, m, "test", nil, &Ciel{CouleurCiel: &couleur}); err != nil {
		t.Fatal(err)
	}
	doc, _, err := ouvreGLB(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	c := doc["scenes"].([]any)[0].(map[string]any)["extras"].(map[string]any)["ciel"].(map[string]any)
	got := c["color"].([]any)
	for k, want := range couleur {
		v, err := got[k].(json.Number).Float64()
		if err != nil || v != want {
			t.Fatalf("color[%d] = %v, attendu %v", k, got[k], want)
		}
	}

	var b2 bytes.Buffer
	if err := EcritGLBCiel(&b2, m, "test", nil, &Ciel{}); err != nil {
		t.Fatal(err)
	}
	doc2, _, err := ouvreGLB(b2.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	c2 := doc2["scenes"].([]any)[0].(map[string]any)["extras"].(map[string]any)["ciel"].(map[string]any)
	if _, ok := c2["color"]; ok {
		t.Fatalf("color presente sans CouleurCiel : %v", c2)
	}
}

func TestCielForgeExport(t *testing.T) {
	m := &MaillageMonde{Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}}}
	color, f23, f27 := [3]float64{0.5, 0.90625, 1}, 1.0, 1.0
	var b bytes.Buffer
	if err := EcritGLBCiel(&b, m, "test", nil, &Ciel{ForgeColor: &color, ForgeField23: &f23, ForgeField27: &f27}); err != nil {
		t.Fatal(err)
	}
	doc, _, err := ouvreGLB(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	c := doc["scenes"].([]any)[0].(map[string]any)["extras"].(map[string]any)["ciel"].(map[string]any)["forge"].(map[string]any)
	if c["field23"].(json.Number).String() != "1" || c["field27"].(json.Number).String() != "1" || c["color"].([]any)[1].(json.Number).String() != "0.90625" {
		t.Fatalf("forge: %v", c)
	}
}
