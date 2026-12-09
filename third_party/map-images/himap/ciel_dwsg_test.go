// LOCAL-CHANGE (infinite-theater-3d, onyx): synthetic dynamic sky decoding (ciel_dwsg.go).
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
)

// cielRacineSynth rend le bloc racine de 6280 octets d'un `dwsg` dont les champs de ciel valent
// ceux de c (les autres octets du bloc valent 0).
func cielRacineSynth(c CielDwsg) []byte {
	racine := make([]byte, dwsgTailleRacine)
	ecrire := func(o int, v float64) {
		binary.LittleEndian.PutUint32(racine[o:], math.Float32bits(float32(v)))
	}
	ecrire(dwsgOffTeinteStatique+0, c.StaticTint[0])
	ecrire(dwsgOffTeinteStatique+4, c.StaticTint[1])
	ecrire(dwsgOffTeinteStatique+8, c.StaticTint[2])
	ecrire(dwsgOffIntStatique, c.StaticIntensity)
	ecrire(dwsgOffTeinteCiel+0, c.SkyTint[0])
	ecrire(dwsgOffTeinteCiel+4, c.SkyTint[1])
	ecrire(dwsgOffTeinteCiel+8, c.SkyTint[2])
	ecrire(dwsgOffIntCiel, c.SkyIntensity)
	for k := range c.SkyColors {
		o := dwsgOffCouleursCiel + k*dwsgEcartCouleurCiel
		ecrire(o+0, c.SkyColors[k][0])
		ecrire(o+4, c.SkyColors[k][1])
		ecrire(o+8, c.SkyColors[k][2])
	}
	return racine
}

// cielRawSynth rend le tag brut d'un `dwsg` dont le bloc racine porte les valeurs de c, par le
// constructeur synthetique de tag partage (synthTagHimap, objets_attaches_test.go) : aucun octet
// de tag de jeu.
func cielRawSynth(c CielDwsg) []byte {
	return synthTagHimap([][]byte{cielRacineSynth(c)})
}

var cielReference = CielDwsg{
	StaticTint:      [3]float64{0.9, 0.95, 1},
	StaticIntensity: 1.0,
	SkyTint:         [3]float64{0.4, 0.5, 0.6},
	SkyIntensity:    2.2,
	SkyColors: [5][3]float64{
		{0.1, 0.2, 0.3}, // +Z
		{0.4, 0.5, 0.6}, // +X
		{0.7, 0.8, 0.9}, // -X
		{1.0, 1.0, 1.0}, // +Y
		{0.0, 0.0, 0.0}, // -Y
	},
}

// cielMemeValeur dit si deux lumieres de ciel portent les memes valeurs a la precision flottante
// f32 pres (la lecture repasse par math.Float32, cf. ciel_dwsg.go).
func cielMemeValeur(a, b CielDwsg) bool {
	pres := func(x, y float64) bool { return math.Abs(x-y) <= 1e-6 }
	if a.StaticIntensity != b.StaticIntensity || a.SkyIntensity != b.SkyIntensity {
		return false
	}
	for k := 0; k < 3; k++ {
		if !pres(a.StaticTint[k], b.StaticTint[k]) || !pres(a.SkyTint[k], b.SkyTint[k]) {
			return false
		}
	}
	for k := 0; k < 5; k++ {
		for c := 0; c < 3; c++ {
			if !pres(a.SkyColors[k][c], b.SkyColors[k][c]) {
				return false
			}
		}
	}
	return true
}

// cielArrondiF32 rend c avec chaque valeur reecrie par f32 (comme la lecture de ciel_dwsg.go).
func cielArrondiF32(c CielDwsg) CielDwsg {
	out := c
	for k := range out.StaticTint {
		out.StaticTint[k] = float64(float32(out.StaticTint[k]))
		out.SkyTint[k] = float64(float32(out.SkyTint[k]))
	}
	out.StaticIntensity = float64(float32(out.StaticIntensity))
	out.SkyIntensity = float64(float32(out.SkyIntensity))
	for k := range out.SkyColors {
		for cc := range out.SkyColors[k] {
			out.SkyColors[k][cc] = float64(float32(out.SkyColors[k][cc]))
		}
	}
	return out
}

// TestCielDwsgLit : un `dwsg` synthetique aux valeurs reelles se lit, a la precision f32 pres (la
// lecture repasse par math.Float32, cf. ciel_dwsg.go).
func TestCielDwsgLit(t *testing.T) {
	got, ok, err := litCielDwsg(cielRawSynth(cielReference))
	if err != nil || !ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
	want := cielArrondiF32(cielReference)
	if !cielMemeValeur(got, want) {
		t.Fatalf("lu %+v, attendu %+v", got, want)
	}
}

// TestCielDwsgRefuse : une valeur NaN, infinie ou negative refuse le ciel (ok=false), sans erreur
// ni valeur par defaut.
func TestCielDwsgRefuse(t *testing.T) {
	cas := map[string]func(*CielDwsg){
		"nan-teinte":       func(c *CielDwsg) { c.StaticTint[1] = math.NaN() },
		"infini-intensite": func(c *CielDwsg) { c.SkyIntensity = math.Inf(1) },
		"négatif-couleur":  func(c *CielDwsg) { c.SkyColors[3][2] = -0.1 },
		"nan-couleur":      func(c *CielDwsg) { c.SkyTint[0] = math.NaN() },
	}
	for nom, muter := range cas {
		c := cielReference
		muter(&c)
		if _, ok, err := litCielDwsg(cielRawSynth(c)); ok || err != nil {
			t.Errorf("%s : ok=%v err=%v, attendu refuse", nom, ok, err)
		}
	}
}

// TestCielDwsgExtras : la forme de l'export `levelupSky` et le chemin vers les extras de scene.
func TestCielDwsgExtras(t *testing.T) {
	c := cielReference
	e := extrasCiel(&c)
	if e == nil {
		t.Fatal("extras nil pour un ciel lu")
	}
	if e["axes"] != "+Z,+X,-X,+Y,-Y" {
		t.Fatalf("axes %v", e["axes"])
	}
	if e["staticIntensity"] != float64(1.0) || e["skyIntensity"] != float64(2.2) {
		t.Fatalf("intensites %v / %v", e["staticIntensity"], e["skyIntensity"])
	}
	if e["staticTint"] == nil || e["skyTint"] == nil || e["skyColors"] == nil {
		t.Fatal("teintes ou couleurs absentes")
	}
	var doc map[string]any
	if err := json.Unmarshal(mustJSON(e), &doc); err != nil {
		t.Fatal(err)
	}
	// Le chemin scene : extrasEclairage porte le ciel sous sa cle.
	scene := extrasEclairage(&MaillageMonde{CielDwsg: &c})
	if scene[CleCielGLB] == nil {
		t.Fatalf("levelupSky absent des extras de scene : %+v", scene)
	}
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

// cielGLB : la forme lue dans le JSON du GLB.
type cielGLB struct {
	StaticTint      [3]float64    `json:"staticTint"`
	StaticIntensity float64       `json:"staticIntensity"`
	SkyTint         [3]float64    `json:"skyTint"`
	SkyIntensity    float64       `json:"skyIntensity"`
	SkyColors       [5][3]float64 `json:"skyColors"`
	Axes            string        `json:"axes"`
}

// TestEcritGLBCiel : la lumiere du ciel sort dans scenes[0].extras.levelupSky, avec ses cinq
// couleurs directionnelles dans l'ordre declare ; l'ecriture se fait a precision complete, le JSON
// rend donc les valeurs posees.
func TestEcritGLBCiel(t *testing.T) {
	c := cielReference
	m := &MaillageMonde{
		Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}},
		CielDwsg:  &c,
	}
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	lenJSON := int(binary.LittleEndian.Uint32(b[12:]))
	var doc struct {
		Scenes []struct {
			Extras struct {
				Sky cielGLB `json:"levelupSky"`
			} `json:"extras"`
		} `json:"scenes"`
	}
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+lenJSON], " "), &doc); err != nil {
		t.Fatal(err)
	}
	s := doc.Scenes[0].Extras.Sky
	got := CielDwsg{StaticTint: s.StaticTint, StaticIntensity: s.StaticIntensity, SkyTint: s.SkyTint,
		SkyIntensity: s.SkyIntensity, SkyColors: s.SkyColors}
	if !cielMemeValeur(got, c) || s.Axes != "+Z,+X,-X,+Y,-Y" {
		t.Fatalf("levelupSky %+v, attendu %+v (axes %q)", s, c, s.Axes)
	}
}

// TestCielDwsgRampes: the three depth ramps read in the tag's order (near value, near distance,
// far value, far distance) and export as {near, far, nearDistance, farDistance} under
// `depthRamps` (Streets' and Recharge's master ramp: 1 at 50 u, 0 at 100 u).
func TestCielDwsgRampes(t *testing.T) {
	racine := cielRacineSynth(cielReference)
	ecrire := func(o int, v float32) { binary.LittleEndian.PutUint32(racine[o:], math.Float32bits(v)) }
	for _, o := range []int{0xC8, 0xD0, 0xD8, 0xE0} {
		ecrire(o, 1)
	}
	ecrire(0xCC, 2)
	ecrire(0xD4, 3)
	ecrire(0xDC, 4)
	ecrire(0xE4, 5)
	ecrire(0xEC, 1)
	ecrire(0xF0, 50)
	ecrire(0xF4, 0)
	ecrire(0xF8, 100)
	c, ok, err := litCielDwsg(synthTagHimap([][]byte{racine}))
	if err != nil || !ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
	want := map[string][4]float64{"sky": {1, 1, 2, 3}, "probe": {1, 1, 4, 5}, "master": {1, 0, 50, 100}}
	for k, w := range want {
		if c.Rampes[k] != w {
			t.Errorf("%s = %v, want %v", k, c.Rampes[k], w)
		}
	}
	e := extrasCiel(&c)
	r, _ := e["depthRamps"].(map[string][]float64)
	if got := r["master"]; len(got) != 4 || got[0] != 1 || got[1] != 0 || got[2] != 50 || got[3] != 100 {
		t.Fatalf("depthRamps.master = %v", got)
	}
	ecrire(0xF4, float32(math.NaN()))
	if c, _, _ := litCielDwsg(synthTagHimap([][]byte{racine})); c.Rampes != nil {
		t.Fatalf("a NaN ramp field must drop the ramps, got %v", c.Rampes)
	}
}