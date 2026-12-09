package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
)

// valeurA lit le decalage d'un mouvement a l'instant t (interpolation lineaire entre ses cles).
func valeurA(mv Boucle, t float64) float64 {
	for i := 1; i < len(mv.Temps); i++ {
		if t <= mv.Temps[i] {
			a, b := mv.Temps[i-1], mv.Temps[i]
			u := (t - a) / (b - a)
			return mv.Decalages[i-1] + u*(mv.Decalages[i]-mv.Decalages[i-1])
		}
	}
	return mv.Decalages[len(mv.Decalages)-1]
}

// TestMobilesPiliersRecharge (LOCAL-CHANGE (infinite-theater-3d): infinite-library 48a4c9b): the
// four Recharge pillars resolve by tag and point, and each loop holds the footage schedule
// (mobiles.go): pair A raised from 0 s and 2 s and sunk 9 s after the half, pair B the mirror,
// 0.59 travel, 215 s period.
func TestMobilesPiliersRecharge(t *testing.T) {
	const bas = -coursePiliersRecharge
	cas := []struct {
		pos     [3]float64
		paire   string
		depart  float64
		premier float64      // start of its first move (s)
		checks  [][2]float64 // instant, decalage attendu
	}{
		{[3]float64{16.482, -11.66, 2.227}, "A", bas, 0, [][2]float64{{0, bas}, {5, 0}, {116.5, 0}, {121.5, bas}, {215, bas}}},
		{[3]float64{13.23, -8.616, 2.227}, "A", bas, 2, [][2]float64{{2, bas}, {7, 0}, {118.5, 0}, {123.5, bas}}},
		{[3]float64{16.482, -8.616, 2.227}, "B", 0, 9, [][2]float64{{0, 0}, {9, 0}, {14, bas}, {107.5, bas}, {112.5, 0}, {215, 0}}},
		{[3]float64{13.23, -11.67, 2.227}, "B", 0, 11, [][2]float64{{11, 0}, {16, bas}, {109.5, bas}, {114.5, 0}}},
	}
	for _, c := range cas {
		mv, ok := mobileDe(0xd1da6809, c.pos)
		if !ok {
			t.Fatalf("%v: no motion", c.pos)
		}
		if mv.Periode != 215 || mv.Source != "footage" || mv.Groupe != c.paire || mv.Temps[0] != 0 ||
			mv.Temps[len(mv.Temps)-1] != 215 || mv.Decalages[0] != c.depart || len(mv.Temps) != len(mv.Decalages) {
			t.Fatalf("%v: %+v", c.pos, mv)
		}
		for i := 1; i < len(mv.Temps); i++ {
			if mv.Temps[i] <= mv.Temps[i-1] {
				t.Fatalf("%v: times not increasing at %d: %v", c.pos, i, mv.Temps)
			}
		}
		for _, ck := range c.checks {
			if v := valeurA(mv, ck[0]); math.Abs(v-ck[1]) > 1e-9 {
				t.Errorf("%v (%s) at %.1f s: offset %.4f, want %.4f", c.pos, c.paire, ck[0], v, ck[1])
			}
		}
		// Eased: halfway through its first move the pillar is halfway, a quarter in it has gone
		// less than a quarter.
		mi := valeurA(mv, c.premier+dureeMouvementPiliers/2) - c.depart
		quart := valeurA(mv, c.premier+dureeMouvementPiliers/4) - c.depart
		if math.Abs(math.Abs(mi)-coursePiliersRecharge/2) > 1e-3 || math.Abs(quart) >= coursePiliersRecharge/4 || math.Abs(quart) < 1e-3 {
			t.Errorf("%v: half-way %.4f, a quarter in %.4f: not eased", c.pos, mi, quart)
		}
	}
	if _, ok := mobileDe(0xd1da6809, [3]float64{10, -8.62, 2.2}); ok {
		t.Error("a pillar elsewhere took a measured motion")
	}
	if _, ok := mobileDe(0x12345678, [3]float64{16.48, -8.62, 2.2}); ok {
		t.Error("another tag at a pillar's point took its motion")
	}
}

// TestEcritGLBMobile (LOCAL-CHANGE (infinite-theater-3d): infinite-library 48a4c9b): a mobile is
// its own node, named after it, with its motion in the node's extras, beside the structure.
func TestEcritGLBMobile(t *testing.T) {
	mv, _ := mobileDe(0xd1da6809, [3]float64{16.48, -8.62, 2.2})
	m := &MaillageMonde{
		Structure: GroupeMaillage{Sommets: []float32{1, 2, 3, 4, 5, 6, 7, 8, 9}, Indices: map[uint32][]uint32{0xA: {0, 1, 2}}},
		Mobiles: []Mobile{{Nom: "mobile:d1da6809@0", Tag: 0xd1da6809, Position: [3]float64{16.48, -8.62, 2.23}, Boucle: mv,
			Groupe: GroupeMaillage{Sommets: []float32{16, -8, 2, 17, -8, 2, 16, -9, 3}, Indices: map[uint32][]uint32{0xA: {0, 1, 2}}}}},
		Materiaux: map[uint32]Materiau{0xA: {ID: 0xA}},
	}
	var buf bytes.Buffer
	if err := EcritGLB(&buf, m, "test", nil); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	n := int(binary.LittleEndian.Uint32(b[12:]))
	var doc gltfDoc
	if err := json.Unmarshal(bytes.TrimRight(b[20:20+n], " "), &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Nodes) != 2 || doc.Nodes[0].Name != "structure" || doc.Nodes[1].Name != "mobile:d1da6809@0" {
		t.Fatalf("nodes %+v", doc.Nodes)
	}
	ex, _ := doc.Nodes[1].Extras[CleMouvementGLB].(map[string]any)
	times, _ := ex["times"].([]any)
	offsets, _ := ex["offsets"].([]any)
	if ex["source"] != "footage" || ex["period"] != 215.0 || ex["path"] != "translation.y" || ex["additive"] != true ||
		ex["tag"] != "d1da6809" || ex["group"] != "B" || ex["phase"] != 73.0 || ex["phaseAt"] != "matchStart" || len(times) != len(mv.Temps) || len(offsets) != len(times) {
		t.Fatalf("motion extras %+v", ex)
	}
	if doc.Nodes[0].Extras[CleMouvementGLB] != nil {
		t.Fatal("the structure carries a motion")
	}
}

// TestMobilesPhaseFilm (LOCAL-CHANGE (infinite-theater-3d): infinite-library 4bbe8f2): with the
// phase, the loop reproduces what match film 1ed01f55 shows (mobiles.go header): the clock reads
// 12:00 at film 12.6 s.
func TestMobilesPhaseFilm(t *testing.T) {
	const bas = -coursePiliersRecharge
	const debutMatch = 12.6
	a := func(pos [2]float64, film float64) float64 {
		mv, ok := mobileDe(0xd1da6809, [3]float64{pos[0], pos[1], 2.23})
		if !ok {
			t.Fatalf("%v: no motion", pos)
		}
		clip := math.Mod(film-debutMatch+mv.Phase, mv.Periode)
		return valeurA(mv, clip)
	}
	p0, p1, p2, p3 := [2]float64{16.48, -8.62}, [2]float64{16.48, -11.66}, [2]float64{13.23, -8.62}, [2]float64{13.23, -11.67}
	cas := []struct {
		nom    string
		pos    [2]float64
		film   float64
		veut   float64
		tolere float64
	}{
		{"clambers onto pillar 2 raised", p2, 48.5, 0, 0.01},
		{"lands on pillar 2 down", p2, 72.2, bas, 0.01},
		{"pillar 0 low before its rise", p0, 47.4, bas, 0.15},
		{"pillar 0 raised again", p0, 51.7, 0, 0.15},
		{"pillar 1 raised", p1, 51.7, 0, 0.01},
		{"A down: pillar 1", p1, 70.75, bas, 0.01},
		{"A down: pillar 2", p2, 70.75, bas, 0.01},
		{"B raised: pillar 0", p0, 70.75, 0, 0.01},
		{"B raised: pillar 3", p3, 70.75, 0, 0.01},
	}
	for _, c := range cas {
		if v := a(c.pos, c.film); math.Abs(v-c.veut) > c.tolere {
			t.Errorf("%s: film %.2f s offset %.3f, want %.3f", c.nom, c.film, v, c.veut)
		}
	}
}