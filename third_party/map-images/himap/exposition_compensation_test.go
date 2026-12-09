// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/exposition_compensation_test.go (infinite-library 85a64c2,
// 2026-11-29); the tests build their function bytes by hand, no game file.
package himap

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"math"
	"testing"
)

// synthFonctionCfxs builds made-up mapping function bytes (no game byte): type, function flags,
// output Min/Max, then the sub-function words.
func synthFonctionCfxs(typ, drapeaux uint8, min, max float32, mots ...uint32) []byte {
	b := make([]byte, fonctionCfxsEntete+4*len(mots))
	b[0], b[1] = typ, drapeaux
	putF32(b, 4, min)
	putF32(b, 8, max)
	binary.LittleEndian.PutUint32(b[0x1C:], uint32(4*len(mots)))
	for i, m := range mots {
		binary.LittleEndian.PutUint32(b[fonctionCfxsEntete+4*i:], m)
	}
	return b
}

func fbits(v float32) uint32 { return math.Float32bits(v) }

// TestFonctionCfxsCompensation: a multi-spline compensation decodes piece by piece and evaluates
// as the exe does: the first piece whose end is at or past x, Min + (Max - Min) v; a kind-10
// piece in u = sign(t)|t|^e; the [0, 1] clamp under function flags bit 2; a constant is Min.
func TestFonctionCfxsCompensation(t *testing.T) {
	// Two pieces on min -2 / max 2: a line to 0.5, then a kind-10 piece on t = (x - 0.5) / 0.5
	// with exponent 2 (u = t^2) and coefficients 0, 0, 1, 0.25 (v = u + 0.25).
	b := synthFonctionCfxs(fonctionCfxsTypeSplines, 0, -2, 2,
		2,
		MorceauLigne, fbits(0.5), fbits(-0.5), fbits(0.75),
		MorceauCubiqueLocal, fbits(math.MaxFloat32), fbits(0), fbits(0), fbits(1), fbits(0.25), fbits(0.5), fbits(0.5), fbits(2))
	f, err := litFonctionCfxs(0x10, b)
	if err != nil {
		t.Fatal(err)
	}
	if f.ParDefaut() || len(f.Morceaux) != 2 || f.Morceaux[1].Exposant != 2 || f.Morceaux[1].Debut != 0.5 {
		t.Fatalf("decoded %+v", f)
	}
	near := func(got, want float64) bool { return math.Abs(got-want) < 1e-6 }
	cases := []struct{ x, want float64 }{
		{0, -2 + 4*0.75},              // line: v = 0.75
		{0.5, -2 + 4*(0.5*-0.5+0.75)}, // line holds at its end
		{1, -2 + 4*(1+0.25)},          // t = 1, u = 1
		{0.75, -2 + 4*(0.25+0.25)},    // t = 0.5, u = 0.25
		{-1, -2 + 4*(-1*-0.5+0.75)},   // below every end: the first piece, extrapolated
	}
	for _, c := range cases {
		if got := f.Valeur(c.x); !near(got, c.want) {
			t.Errorf("Valeur(%g) = %g, want %g", c.x, got, c.want)
		}
	}
	// Function flags bit 2 clamps v to [0, 1]: at x = 1, v = 1.25 -> 1.
	b[1] = fonctionCfxsDrapBornee
	if f, _ := litFonctionCfxs(0x10, b); !near(f.Valeur(1), 2) {
		t.Errorf("clamped Valeur(1) = %g, want 2", f.Valeur(1))
	}
	// A constant is its Min whatever x.
	k, err := litFonctionCfxs(0x11, synthFonctionCfxs(fonctionCfxsTypeConst, 0, 0, 0))
	if err != nil || !k.Constante() || !k.ParDefaut() || k.Valeur(0.3) != 0 {
		t.Fatalf("constant %+v, %v", k, err)
	}
	// A Bezier piece and an unknown type are refused, never approximated.
	if _, err := litFonctionCfxs(0, synthFonctionCfxs(fonctionCfxsTypeSplines, 0, 0, 1, 1, MorceauBezier, fbits(1), 0, 0, 0, 0)); !errors.Is(err, ErrFonctionCfxs) {
		t.Errorf("Bezier piece: %v", err)
	}
	if _, err := litFonctionCfxs(0, synthFonctionCfxs(3, 0, 0, 1)); !errors.Is(err, ErrFonctionCfxs) {
		t.Errorf("periodic: %v", err)
	}
}

// TestCompensationResolueEtExportee: "use default" takes the default cfxs's function; the
// export carries the function, its pieces and 33 samples across x in [0, 1].
func TestCompensationResolueEtExportee(t *testing.T) {
	ligne, err := litFonctionCfxs(0x10, synthFonctionCfxs(fonctionCfxsTypeSplines, 0, -2, 2,
		1, MorceauLigne, fbits(math.MaxFloat32), fbits(-0.535), fbits(0.6816)))
	if err != nil {
		t.Fatal(err)
	}
	zero, _ := litFonctionCfxs(0x12, synthFonctionCfxs(fonctionCfxsTypeConst, 0, 0, 0))
	if c := resoutCompensation(ligne, 0x8529952c, &zero, 0x5d); c.Source != CompensationDuNiveau || c.Cfxs != 0x8529952c {
		t.Fatalf("own curve resolved as %+v", c)
	}
	parDefaut := ligne
	parDefaut.Drapeaux = 0x11
	c := resoutCompensation(parDefaut, 0x773ff286, &zero, 0x5d)
	if c.Source != CompensationDuDefaut || c.Cfxs != 0x5d || c.EnStops(4, 0, 4) != 0 || c.DrapeauxNiveau != 0x11 {
		t.Fatalf("use-default resolved as %+v", c)
	}
	own := resoutCompensation(ligne, 0x8529952c, nil, 0)
	// x = (E - min)/(max - min): E = 1 on [0, 2] is x = 0.5.
	if got, want := own.EnStops(1, 0, 2), -2+4*(0.6816-0.535*0.5); math.Abs(got-want) > 1e-6 {
		t.Fatalf("EnStops = %g, want %g", got, want)
	}
	raw, err := json.Marshal(extrasExposition(&ReglagesExposition{Drapeaux: 0x56, Maximum: 2, Compensation: &own}))
	if err != nil {
		t.Fatal(err)
	}
	var e struct {
		Compensation struct {
			Source  string
			Cfxs    uint32
			Type    int
			Min     float32
			Max     float32
			Samples []float64
			Pieces  []MorceauCourbe
		}
	}
	if err := json.Unmarshal(raw, &e); err != nil {
		t.Fatal(err)
	}
	s := e.Compensation
	if s.Source != "level" || s.Cfxs != 0x8529952c || s.Type != 8 || s.Min != -2 || s.Max != 2 ||
		len(s.Samples) != CompensationEchantillons || len(s.Pieces) != 1 || s.Pieces[0].Sorte != MorceauLigne {
		t.Fatalf("exported %s", raw)
	}
	if math.Abs(s.Samples[0]-(-2+4*0.6816)) > 1e-6 || math.Abs(s.Samples[32]-(-2+4*(0.6816-0.535))) > 1e-6 {
		t.Fatalf("samples %v", s.Samples)
	}
}
