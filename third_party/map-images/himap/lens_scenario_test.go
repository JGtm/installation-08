// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func putF32Lens(b []byte, o int, v float32) {
	binary.LittleEndian.PutUint32(b[o:], math.Float32bits(v))
}

// synthLensRecord builds one synthetic lens-flare placement matching lens_scenario.go's layout.
func synthLensRecord(lens uint32, pos, orient [3]float32) []byte {
	r := make([]byte, lensTaille)
	for k, v := range pos {
		putF32Lens(r, lensOffPosition+4*k, v)
	}
	for k, v := range orient {
		putF32Lens(r, lensOffOrient+4*k, v)
	}
	binary.LittleEndian.PutUint32(r[lensOffReference+refOffGlobalID:], lens)
	return r
}

func TestLitLensFlaresScenarioSynthetic(t *testing.T) {
	root := make([]byte, levlOffLenses+tagBlockFieldSize)
	binary.LittleEndian.PutUint32(root[levlOffLenses+compteTagBlock:], 3)
	var recs []byte
	recs = append(recs, synthLensRecord(0x45e64481, [3]float32{1, 2, 3}, [3]float32{0, float32(math.Pi / 2), 0})...)
	recs = append(recs, synthLensRecord(0, [3]float32{9, 9, 9}, [3]float32{0, 0, 0})...) // empty reference, kept by LitLensFlaresScenario itself
	recs = append(recs, synthLensRecord(0x1234, [3]float32{4, 5, 6}, [3]float32{1, 0, 0})...)
	tag := synthTagHimap([][]byte{root, recs}, synthLien{cible: 1, parent: 0, champ: levlOffLenses})
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		t.Fatal(err)
	}
	abs, n, err := blocLensFlaresScenario(ti)
	if err != nil {
		t.Fatal(err)
	}
	if n != 3 {
		t.Fatalf("%d records, want 3", n)
	}
	var out []LensFlareScenario
	for i := 0; i < n; i++ {
		out = append(out, lensFlareDe(ti.tag, abs+i*lensTaille))
	}
	near := func(a, b float64) bool { return math.Abs(a-b) < 1e-5 }
	if out[0].Lens != 0x45e64481 || out[0].Position != [3]float64{1, 2, 3} || !near(out[0].Orientation[1], math.Pi/2) {
		t.Fatalf("record 0: %+v", out[0])
	}
	if out[1].Lens != 0 {
		t.Fatalf("record 1 (empty reference): Lens %#x, want 0", out[1].Lens)
	}
	if out[2].Lens != 0x1234 || out[2].Position != [3]float64{4, 5, 6} {
		t.Fatalf("record 2: %+v", out[2])
	}
}

func TestBlocLensFlaresScenarioEmpty(t *testing.T) {
	root := make([]byte, levlOffLenses+tagBlockFieldSize)
	tag := synthTagHimap([][]byte{root})
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		t.Fatal(err)
	}
	abs, n, err := blocLensFlaresScenario(ti)
	if err != nil || n != 0 || abs != 0 {
		t.Fatalf("abs=%d n=%d err=%v, want 0, 0, nil", abs, n, err)
	}
}

func TestExtrasLensFlares(t *testing.T) {
	ls := []LensFlareScenario{
		{Lens: 0x1, Position: [3]float64{1, 2, 3}, Orientation: [3]float64{0, 0, 0}},
		{Lens: 0}, // empty reference, left out
		{Lens: 0x2, Position: [3]float64{4, 5, 6}, Orientation: [3]float64{0.1, 0.2, 0.3}},
	}
	out := extrasLensFlares(ls)
	if len(out) != 2 {
		t.Fatalf("%d entries, want 2: %+v", len(out), out)
	}
	if out[0]["lens"] != "00000001" || out[1]["lens"] != "00000002" {
		t.Fatalf("lens ids %v / %v", out[0]["lens"], out[1]["lens"])
	}
	if extrasLensFlares(nil) != nil {
		t.Fatal("no lens flares must publish nothing")
	}
	if extrasLensFlares([]LensFlareScenario{{Lens: 0}}) != nil {
		t.Fatal("only an empty reference must publish nothing")
	}
}
