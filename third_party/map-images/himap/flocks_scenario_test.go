// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func putF32Flock(b []byte, o int, v float32) {
	binary.LittleEndian.PutUint32(b[o:], math.Float32bits(v))
}

// synthFlockRecord builds one synthetic flock placement matching flocks_scenario.go's record
// layout (the flck reference only; the point sub-block is linked separately by the caller).
func synthFlockRecord(flck uint32) []byte {
	r := make([]byte, flockTaille)
	binary.LittleEndian.PutUint32(r[flockOffReference+refOffGlobalID:], flck)
	return r
}

// synthFlockPoint builds one synthetic flock point sub-block (position +0x08, extra +0x14).
func synthFlockPoint(pos [3]float32, extra float32) []byte {
	p := make([]byte, pointFlockTaille)
	for k, v := range pos {
		putF32Flock(p, pointOffPosition+4*k, v)
	}
	putF32Flock(p, pointOffExtra, extra)
	return p
}

func TestBlocFlocksScenarioSynthetic(t *testing.T) {
	root := make([]byte, levlOffFlocks+tagBlockFieldSize)
	binary.LittleEndian.PutUint32(root[levlOffFlocks+compteTagBlock:], 2)
	var recs []byte
	recs = append(recs, synthFlockRecord(0x9)...)
	recs = append(recs, synthFlockRecord(0)...) // empty reference
	point := synthFlockPoint([3]float32{10, 20, 30}, 1.5)
	tag := synthTagHimap([][]byte{root, recs, point},
		synthLien{cible: 1, parent: 0, champ: levlOffFlocks},
		synthLien{cible: 2, parent: 1, champ: flockOffPoints})
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		t.Fatal(err)
	}
	abs, n, err := blocFlocksScenario(ti)
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("%d records, want 2", n)
	}
	cible := cibleBlocFlocks(ti)
	if cible != 1 {
		t.Fatalf("cibleBlocFlocks = %d, want 1", cible)
	}
	// Record 0: a flck reference and a point sub-block (offset flockOffPoints of record 0, i.e.
	// field offset flockOffPoints+0*flockTaille of the records block).
	blocPoints := ti.subBlockTarget(cible, flockOffPoints)
	if blocPoints != 2 {
		t.Fatalf("subBlockTarget for record 0's points = %d, want 2", blocPoints)
	}
	pabs, ptaille := ti.blockAbs(blocPoints)
	if ptaille < pointFlockTaille {
		t.Fatalf("point sub-block of %d bytes, want >= %d", ptaille, pointFlockTaille)
	}
	var pos [3]float64
	for k := 0; k < 3; k++ {
		pos[k] = f32(ti.tag, pabs+pointOffPosition+4*k)
	}
	if pos != [3]float64{10, 20, 30} {
		t.Fatalf("point position %v, want {10 20 30}", pos)
	}
	_ = abs
}

func TestExtrasFlocks(t *testing.T) {
	fs := []FlockScenario{
		{Flck: 0x9, Creature: 0x1a, Position: [3]float64{1, 2, 3}},
		{Flck: 0}, // empty reference, left out
		{Flck: 0x8, ProxyObject: 0x2b, Position: [3]float64{4, 5, 6}},
	}
	out := extrasFlocks(fs)
	if len(out) != 2 {
		t.Fatalf("%d entries, want 2: %+v", len(out), out)
	}
	if out[0]["flock"] != "00000009" || out[0]["creature"] != "0000001a" {
		t.Fatalf("entry 0: %v", out[0])
	}
	if _, ok := out[0]["scenery"]; ok {
		t.Fatalf("entry 0 has no scenery reference but published one: %v", out[0])
	}
	if out[1]["flock"] != "00000008" || out[1]["scenery"] != "0000002b" {
		t.Fatalf("entry 1: %v", out[1])
	}
	if _, ok := out[1]["creature"]; ok {
		t.Fatalf("entry 1 has no creature reference but published one: %v", out[1])
	}
	if extrasFlocks(nil) != nil {
		t.Fatal("no flocks must publish nothing")
	}
	if extrasFlocks([]FlockScenario{{Flck: 0}}) != nil {
		t.Fatal("only an empty reference must publish nothing")
	}
}
