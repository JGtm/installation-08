package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
)

// soleilRecharge: the expected direction for Recharge (latitude 28, azimut 250): yaw 340,
// elevation 62, matched against the game's Control Room (LOCAL-CHANGE, onyx).
var soleilRecharge = [3]float64{0.4412, -0.1606, 0.8829}

func procheDe(a, b [3]float64, tol float64) bool {
	for k := range a {
		if math.Abs(a[k]-b[k]) > tol {
			return false
		}
	}
	return true
}

// enregistrementSoleil fabrique un enregistrement « Dynamic Suns » de 0x34 octets.
func enregistrementSoleil(drapeaux uint16, couleur [3]float32, intensite, heure, lat, az, saison float32) []byte {
	b := make([]byte, soleilTaille)
	binary.LittleEndian.PutUint16(b[soleilOffDrap:], drapeaux)
	put := func(o int, v float32) { binary.LittleEndian.PutUint32(b[o:], math.Float32bits(v)) }
	for k, v := range couleur {
		put(soleilOffCouleur+4*k, v)
	}
	put(soleilOffIntens, intensite)
	put(soleilOffHeure, heure)
	put(soleilOffLat, lat)
	put(soleilOffAzimut, az)
	put(soleilOffSaison, saison)
	return b
}

func TestDirectionSoleilRecharge(t *testing.T) {
	d := DirectionSoleil(28, 250)
	if !procheDe(d, soleilRecharge, 0.001) {
		t.Fatalf("Recharge: %v, want %v", d, soleilRecharge)
	}
	if n := math.Sqrt(d[0]*d[0] + d[1]*d[1] + d[2]*d[2]); math.Abs(n-1) > 1e-9 {
		t.Fatalf("norm %v", n)
	}
}

// TestDirectionSoleilRechargeAngles: in the viewer's sense (atan2(y, x), asin(z)), Recharge is
// yaw 340 (-20), elevation 62: Forge's yaw 250 + 90 and its pitch 28 counted from the zenith.
func TestDirectionSoleilRechargeAngles(t *testing.T) {
	d := DirectionSoleil(28, 250)
	az := math.Atan2(d[1], d[0]) * 180 / math.Pi
	el := math.Asin(d[2]) * 180 / math.Pi
	if math.Abs(az-(-20)) > 0.01 || math.Abs(el-62) > 0.01 {
		t.Fatalf("Recharge: yaw %v elevation %v, want -20 / 62", az, el)
	}
}

// TestDirectionSoleilDirect: pitch 0 is the zenith whatever the yaw, pitch 90 the horizon at
// world yaw azimut + 90, and a pitch past 90 puts the sun below the horizon.
func TestDirectionSoleilDirect(t *testing.T) {
	if d := DirectionSoleil(0, 123); !procheDe(d, [3]float64{0, 0, 1}, 1e-9) {
		t.Fatalf("pitch 0: %v, want the zenith", d)
	}
	if d := DirectionSoleil(90, 0); !procheDe(d, [3]float64{0, 1, 0}, 1e-9) {
		t.Fatalf("pitch 90, yaw 0: %v, want world +Y", d)
	}
	if d := DirectionSoleil(120, 0); d[2] >= 0 {
		t.Fatalf("pitch 120: %v, want below the horizon", d)
	}
}

func TestParametresSoleil(t *testing.T) {
	const tout = uint16(0x3FF)
	p, err := litParametresSoleil(enregistrementSoleil(tout, [3]float32{1, 0.910, 0.804}, 9, 0, 28, 250, 0))
	if err != nil {
		t.Fatal(err)
	}
	s, ok := p.Soleil()
	if !ok || !procheDe(s.Direction, soleilRecharge, 0.01) {
		t.Fatalf("Recharge : %+v ok=%v", s, ok)
	}
	if !s.AvecIntensite || s.Intensite != 9 || !s.AvecCouleur || math.Abs(s.Couleur[1]-0.910) > 1e-6 {
		t.Fatalf("couleur / intensite : %+v", s)
	}
	cas := []struct {
		nom string
		b   []byte
	}{
		{"sans remplacement du soleil principal", enregistrementSoleil(tout&^SoleilRemplacePrincipal, [3]float32{1, 1, 1}, 9, 0, 28, 250, 0)},
		{"sans azimut", enregistrementSoleil(tout&^SoleilAzimut, [3]float32{1, 1, 1}, 9, 0, 28, 250, 0)},
		{"eteint", enregistrementSoleil(tout, [3]float32{1, 1, 1}, 0, 0, 28, 250, 0)},
		{"sous l'horizon", enregistrementSoleil(tout, [3]float32{1, 1, 1}, 9, 0, 120, 250, 0)},
	}
	for _, c := range cas {
		p, err := litParametresSoleil(c.b)
		if err != nil {
			t.Fatal(err)
		}
		if s, ok := p.Soleil(); ok {
			t.Fatalf("%s : soleil rendu %+v, attendu aucun", c.nom, s)
		}
	}
	if _, err := litParametresSoleil(make([]byte, soleilTaille-1)); err == nil {
		t.Fatal("enregistrement tronque accepte")
	}
}

// TestDirectionSoleilJeuRechargeExacte: a zero hour angle and season (Recharge) give exactly
// the old direction, through DirectionSoleilJeu and through ParametresSoleil.Soleil alike.
func TestDirectionSoleilJeuRechargeExacte(t *testing.T) {
	d, ok := DirectionSoleilJeu(0, 28, 250, 0)
	if !ok || d != DirectionSoleil(28, 250) {
		t.Fatalf("Recharge : %v ok=%v, attendu exactement %v", d, ok, DirectionSoleil(28, 250))
	}
	p, err := litParametresSoleil(enregistrementSoleil(0x3FF, [3]float32{1, 0.910, 0.804}, 9, 0, 28, 250, 0))
	if err != nil {
		t.Fatal(err)
	}
	if s, ok := p.Soleil(); !ok || s.Direction != DirectionSoleil(28, 250) {
		t.Fatalf("Recharge par Soleil() : %+v ok=%v", s, ok)
	}
}

// TestDirectionSoleilJeuExecutable: the directions the game's own code returns (0x1405db374
// then 0x140501c24, emulated 2026-11-27, infinite-library
// docs/research/sun-intensity-fill.md section 6) for the eight census suns with a nonzero
// hour angle or season, and three edge cases.
func TestDirectionSoleilJeuExecutable(t *testing.T) {
	cas := []struct {
		nom                             string
		heure, latitude, azimut, saison float64
		jeu                             [3]float64
	}{
		{"Recharge", 0, 28, 250, 0, [3]float64{0.4411590, -0.1605687, 0.8829476}},
		{"btb_highpower", 0, 35, 285, -0.5, [3]float64{0.8440595, 0.2261650, 0.4862233}},
		{"catalyst", 22, 56, 0, 0, [3]float64{-0.3746067, 0.7686702, 0.5184746}},
		{"ctf_bazaar", 346, 22, -8, 0, [3]float64{0.2901540, 0.3262729, 0.8996425}},
		{"ctf_breaker", 30, 30, -8, 0, [3]float64{-0.4348704, 0.4983851, 0.7500000}},
		{"fo03_space", 345, 35, 200, 0, [3]float64{-0.0537202, -0.6091415, 0.7912401}},
		{"forest", 10.4, 16, 10.5, 0, [3]float64{-0.2269021, 0.2336722, 0.9454696}},
		{"ridgeline", 51, 23.5, 81, 0, [3]float64{-0.3694239, -0.7283222, 0.5771245}},
		{"sgh_streets", 320, 22, 220, 0, [3]float64{-0.3079462, -0.6330041, 0.7102641}},
		{"sous l'horizon", 0, 120, 30, 0, [3]float64{-0.4330126, 0.7500001, -0.5}},
		{"angle horaire 90", 90, 0, 0, 0, [3]float64{-1, 0, 0}},
		{"saison seule", 0, 0, 0, 0.3, [3]float64{0, 0, 1}},
	}
	for _, c := range cas {
		d, ok := DirectionSoleilJeu(c.heure, c.latitude, c.azimut, c.saison)
		if !ok || !procheDe(d, c.jeu, 2e-6) {
			t.Errorf("%s : %v ok=%v, le jeu rend %v", c.nom, d, ok, c.jeu)
		}
		if n := math.Sqrt(d[0]*d[0] + d[1]*d[1] + d[2]*d[2]); math.Abs(n-1) > 1e-12 {
			t.Errorf("%s : norme %v", c.nom, n)
		}
	}
}

// TestEcritGLBSoleil : le soleil sort dans scenes[0].extras.levelupSun en axes Halo ; sans
// soleil, la scene n'a pas d'extras.
func TestEcritGLBSoleil(t *testing.T) {
	scene := func(s *Soleil) map[string]json.RawMessage {
		m := &MaillageMonde{
			Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}},
			Soleil:    s,
		}
		var buf bytes.Buffer
		if err := EcritGLB(&buf, m, "test", nil); err != nil {
			t.Fatal(err)
		}
		b := buf.Bytes()
		lenJSON := int(binary.LittleEndian.Uint32(b[12:]))
		var doc struct {
			Scenes []map[string]json.RawMessage `json:"scenes"`
		}
		if err := json.Unmarshal(bytes.TrimRight(b[20:20+lenJSON], " "), &doc); err != nil {
			t.Fatal(err)
		}
		return doc.Scenes[0]
	}
	if _, ok := scene(nil)["extras"]; ok {
		t.Fatal("extras de scene sans soleil")
	}
	var extras struct {
		Sun struct {
			Dir       [3]float64 `json:"dir"`
			Intensity *float64   `json:"intensity"`
			Color     *[3]float64
		} `json:"levelupSun"`
	}
	brut := scene(&Soleil{Direction: soleilRecharge, Intensite: 9, AvecIntensite: true})["extras"]
	if err := json.Unmarshal(brut, &extras); err != nil {
		t.Fatalf("extras %s : %v", brut, err)
	}
	if extras.Sun.Dir != soleilRecharge || extras.Sun.Intensity == nil || *extras.Sun.Intensity != 9 || extras.Sun.Color != nil {
		t.Fatalf("levelupSun : %s", brut)
	}
}
