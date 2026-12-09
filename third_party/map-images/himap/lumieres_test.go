package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
)

// TestDirectionProjecteur : vers le bas a orientation nulle ; le premier et le troisieme angle
// seuls ne bougent pas un faisceau vertical ; le deuxieme l'incline, le premier tourne
// l'inclinaison autour de Z.
func TestDirectionProjecteur(t *testing.T) {
	cas := []struct {
		o, attendu [3]float64
	}{
		{[3]float64{0, 0, 0}, [3]float64{0, 0, -1}},
		{[3]float64{-math.Pi, 0, math.Pi}, [3]float64{0, 0, -1}},
		{[3]float64{0, -math.Pi / 2, 0}, [3]float64{0, 1, 0}},
		{[3]float64{math.Pi / 2, -math.Pi / 2, 0}, [3]float64{-1, 0, 0}},
	}
	for _, c := range cas {
		if d := DirectionProjecteur(c.o); !procheDe(d, c.attendu, 1e-9) {
			t.Errorf("orientation %v : %v, attendu %v", c.o, d, c.attendu)
		}
	}
}

// TestAxeLumiereSpotPitch (LOCAL-CHANGE, fix/spot-lamp-pitch): a native spot tilts by +pitch
// (Recharge #76 6ac6b9b6 onto the grenade pad, #145 37e914cb onto the floor; INFERRED, Library
// new-decoder-manager); a Forge spot and the baked sun keep DirectionProjecteur.
func TestAxeLumiereSpotPitch(t *testing.T) {
	h := math.Sqrt2 / 2
	for _, c := range []struct {
		nom     string
		l       Lumiere
		attendu [3]float64
	}{
		{"#76 6ac6b9b6", Lumiere{Type: LumiereProjecteur, Orientation: [3]float64{-math.Pi / 2, -math.Pi / 4, 0}}, [3]float64{-h, 0, -h}},
		{"#145 37e914cb", Lumiere{Type: LumiereProjecteur, Orientation: [3]float64{0, -math.Pi / 4, 0}}, [3]float64{0, -h, -h}},
		{"forge spot", Lumiere{Type: LumiereProjecteur, Forge: &ForgeLampe{}, Orientation: [3]float64{0, -math.Pi / 4, 0}}, [3]float64{0, h, -h}},
		{"baked sun", Lumiere{Type: LumiereSoleil, Orientation: [3]float64{0, -math.Pi / 4, 0}}, [3]float64{0, h, -h}},
	} {
		if d := AxeLumiere(c.l); !procheDe(d, c.attendu, 1e-9) {
			t.Errorf("%s: %v, want %v", c.nom, d, c.attendu)
		}
	}
	// The published entry carries the corrected axis.
	e := extrasLumieres([]Lumiere{{Type: LumiereProjecteur, Orientation: [3]float64{-math.Pi / 2, -math.Pi / 4, 0}, Portee: 6, Energie: 8, ConeExterieur: 120}}, nil)
	if len(e) != 1 || !procheDe(e[0]["direction"].([3]float64), [3]float64{-h, 0, -h}, 1e-9) {
		t.Fatalf("extras: %+v", e)
	}
}

// TestEcritGLBLumieres : omni et projecteurs publies avec leur direction, les autres types non.
func TestEcritGLBLumieres(t *testing.T) {
	m := &MaillageMonde{
		Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}},
		Lumieres: []Lumiere{
			{Type: LumiereOmni, Position: [3]float64{1, 2, 3}, Couleur: [3]float64{0, 0.4, 1}, Energie: 20, Portee: 7},
			{Type: LumiereProjecteur, Couleur: [3]float64{1, 1, 1}, Energie: 3, Portee: 7, ConeInterieur: 80, ConeExterieur: 100},
			{Type: LumierePlane, Couleur: [3]float64{1, 1, 1}, Energie: 1, Portee: 1},
		},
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
				Lights []struct {
					Type      string     `json:"type"`
					Position  [3]float64 `json:"position"`
					Direction [3]float64 `json:"direction"`
					Energy    float64    `json:"energy"`
					Cone      [2]float64 `json:"cone"`
				} `json:"levelupLights"`
			} `json:"extras"`
		} `json:"scenes"`
	}
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+lenJSON], " "), &doc); err != nil {
		t.Fatal(err)
	}
	ls := doc.Scenes[0].Extras.Lights
	if len(ls) != 2 || ls[0].Type != "omni" || ls[0].Position != [3]float64{1, 2, 3} || ls[1].Type != "spot" ||
		ls[1].Direction != [3]float64{0, 0, -1} || ls[1].Cone != [2]float64{80, 100} {
		t.Fatalf("levelupLights : %+v", ls)
	}
}

// LOCAL-CHANGE: Recharge's synthetic type-4 record uses the spotlight direction convention.
func TestBakedSunDirection(t *testing.T) {
	tag := make([]byte, lumiereTaille)
	tag[lumOffActive] = 1
	binary.LittleEndian.PutUint32(tag[lumOffType:], 4)
	for i, v := range []float32{2.576045, -0.470880, 0.192449} {
		binary.LittleEndian.PutUint32(tag[lumOffOrient+4*i:], math.Float32bits(v))
	}
	l, ok := lumiereDe(tag, 0)
	if !ok || l.Type != LumiereSoleil {
		t.Fatalf("sun: %+v, active %v", l, ok)
	}
	if d := DirectionProjecteur(l.Orientation); !procheDe(d, [3]float64{-0.243112268, -0.383032009, -0.891169403}, 1e-6) {
		t.Fatalf("direction: %v", d)
	}
}

// TestLumiereOmbres (LOCAL-CHANGE, onyx fix/native-lamp-shadows): bytes +0x158 / +0x159 == 1 are
// the static and dynamic shadow switches (Streets #152 1/0, #153 0/1); +0x164 alone is not one;
// a native spot publishes both as `staticShadows` / `dynamicShadows`.
func TestLumiereOmbres(t *testing.T) {
	rec := func(b158, b159, b164 byte) Lumiere {
		tag := make([]byte, lumiereTaille)
		tag[lumOffActive] = 1
		binary.LittleEndian.PutUint32(tag[lumOffType:], uint32(LumiereProjecteur))
		tag[0x158], tag[0x159], tag[0x164] = b158, b159, b164
		l, ok := lumiereDe(tag, 0)
		if !ok {
			t.Fatal("record not active")
		}
		return l
	}
	for _, c := range []struct {
		b158, b159, b164 byte
		st, dyn          bool
	}{{1, 0, 1, true, false}, {0, 1, 1, false, true}, {0, 0, 1, false, false}, {2, 2, 0, false, false}} {
		if l := rec(c.b158, c.b159, c.b164); l.OmbreStatique != c.st || l.OmbreDynamique != c.dyn {
			t.Errorf("bytes %d/%d/%d: static %v dynamic %v", c.b158, c.b159, c.b164, l.OmbreStatique, l.OmbreDynamique)
		}
	}
	l := rec(1, 0, 0)
	l.Portee, l.Energie, l.ConeExterieur = 5, 1, 60
	e := extrasLumieres([]Lumiere{l}, nil)
	if len(e) != 1 || e[0]["staticShadows"] != true || e[0]["dynamicShadows"] != false {
		t.Fatalf("extras: %+v", e)
	}
	if _, ok := extrasLumieres([]Lumiere{{Type: LumiereProjecteur, Forge: &ForgeLampe{StaticShadows: true}}}, nil)[0]["staticShadows"]; ok {
		t.Fatal("a Forge light carries its shadow flags only in `forge`")
	}
}

func TestBakedSunGLB(t *testing.T) {
	m := &MaillageMonde{Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}}, Lumieres: []Lumiere{{Type: LumiereSoleil, Orientation: [3]float64{2.576045, -0.470880, 0.192449}, Couleur: [3]float64{1, 0.787753, 0.547712}, Energie: 8}}}
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	n := int(binary.LittleEndian.Uint32(b[12:]))
	var doc struct {
		Scenes []struct {
			Extras struct {
				Sun struct {
					Direction [3]float64 `json:"direction"`
					Color     [3]float64 `json:"color"`
					Energy    float64    `json:"energy"`
				} `json:"levelupBakedSun"`
			} `json:"extras"`
		} `json:"scenes"`
	}
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+n], " "), &doc); err != nil {
		t.Fatal(err)
	}
	sun := doc.Scenes[0].Extras.Sun
	if !procheDe(sun.Direction, [3]float64{-0.243112268, -0.383032009, -0.891169403}, 1e-6) || sun.Color != [3]float64{1, 0.787753, 0.547712} || sun.Energy != 8 {
		t.Fatalf("sun: %+v", sun)
	}
}
