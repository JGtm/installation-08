// LOCAL-CHANGE (infinite-theater-3d): synthetic depth fog decoding.
package himap

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
)

// putCoucheProfondeur writes one depth-fog layer at off: flags, base, height, thickness, falloff end, rgb, intensity.
func putCoucheProfondeur(raw []byte, off int, flags uint32, base, height, thick, end float32, rgb [3]float32, intensity float32) {
	binary.LittleEndian.PutUint32(raw[off:], flags)
	for i, v := range []float32{base, height, thick, end, rgb[0], rgb[1], rgb[2], intensity} {
		putF32(raw, off+4+4*i, v)
	}
}

func approxProfondeur(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

// foggRechargeProfondeur: Recharge's fogg 6de4be75 depth layers (infinite-library ground-fog.md).
func foggRechargeProfondeur() []byte {
	raw := make([]byte, foggTailleRacine)
	putCoucheProfondeur(raw, foggOffCiel, 1, 0, 7, 0.01, 100, [3]float32{0.0297716, 0.0641696, 0.0937255}, 1)
	putCoucheProfondeur(raw, foggOffSol, 1, 1, 30, 0.03, 300, [3]float32{0.289822, 0.587653, 0.75}, 1)
	putCoucheProfondeur(raw, foggOffPlafond, 0|coucheRelative, 500, 100, 0, 3000, [3]float32{0.0307882, 0.0475057, 0.0603922}, 1)
	return raw
}

// dwsgRechargeProfondeur: Recharge's dwsg c4e7ef16 Dynamic Fog replacements (masks 0xff, ground flags 1, sky 3).
func dwsgRechargeProfondeur(groundMask, skyMask uint16) []byte {
	raw := make([]byte, dwsgTailleRacine)
	binary.LittleEndian.PutUint32(raw[dwsgOffEtatDrapeaux:], 0x0001ffff)
	binary.LittleEndian.PutUint16(raw[dwsgOffBrouillDrapeaux:], 0x03ff)
	binary.LittleEndian.PutUint16(raw[0x810:], groundMask)
	binary.LittleEndian.PutUint16(raw[0x84c:], skyMask)
	rgb := [3]float32{0.430812, 0.618309, 1}
	putCoucheProfondeur(raw, 0x814, 1, 4, 100, 0, 4000, rgb, 0.5)
	putCoucheProfondeur(raw, 0x850, 3, 4, 100, 0.1, 4000, rgb, 0.5)
	return raw
}

func TestDepthFogFoggLayout(t *testing.T) {
	raw := foggRechargeProfondeur()
	putF32(raw, foggOffBiaisProfondeur, 2.5)
	p := litProfondeurFogg(raw, 0)
	if !p.Lu || p.Biais != 2.5 {
		t.Fatalf("read %+v", p)
	}
	g := p.Sol
	if !g.Actif || g.RelatifCamera || g.Base != 1 || g.Hauteur != 30 || !approxProfondeur(g.Epaisseur, 0.03) || g.FinChute != 300 || !approxProfondeur(g.Couleur[1], 0.587653) || g.Intensite != 1 {
		t.Fatalf("ground %+v", g)
	}
	if s := p.Ciel; !s.Actif || s.Base != 0 || s.Hauteur != 7 || !approxProfondeur(s.Epaisseur, 0.01) || !approxProfondeur(s.Couleur[2], 0.0937255) {
		t.Fatalf("sky %+v", s)
	}
	// The ceiling has Enabled only: a set bit 1 is not camera-relative.
	if c := p.Plafond; c.Actif || c.RelatifCamera || c.Base != 500 || c.FinChute != 3000 {
		t.Fatalf("ceiling %+v", c)
	}
	if p.FoggSol != p.Sol || p.FoggCiel != p.Ciel {
		t.Fatalf("fogg copies %+v", p)
	}
}

func TestDepthFogDwsgReplaces(t *testing.T) {
	p := litProfondeurFogg(foggRechargeProfondeur(), 0)
	remplaceProfondeurDwsg(&p, dwsgRechargeProfondeur(0xff, 0xff), 0, 0x03ff)
	if !p.RemplaceSol || !p.RemplaceCiel {
		t.Fatalf("flags %+v", p)
	}
	s := p.Ciel
	if !s.Actif || !s.RelatifCamera || s.Base != 4 || s.Hauteur != 100 || !approxProfondeur(s.Epaisseur, 0.1) || s.FinChute != 4000 || !approxProfondeur(s.Couleur[0], 0.430812) || s.Intensite != 0.5 {
		t.Fatalf("sky %+v", s)
	}
	if g := p.Sol; !g.Actif || g.RelatifCamera || g.Epaisseur != 0 || g.Base != 4 {
		t.Fatalf("ground %+v", g)
	}
	// The fogg's own values stay readable.
	if p.FoggSol.Epaisseur == 0 || p.FoggSol.Base != 1 {
		t.Fatalf("fogg ground %+v", p.FoggSol)
	}
}

func TestDepthFogDwsgMasks(t *testing.T) {
	// Only the sky's color (bit 5) replaced; the ground's mask carries the function bit alone.
	p := litProfondeurFogg(foggRechargeProfondeur(), 0)
	remplaceProfondeurDwsg(&p, dwsgRechargeProfondeur(1<<7, 1<<5), 0, 0x03ff)
	if p.RemplaceSol || !p.RemplaceCiel {
		t.Fatalf("flags %+v", p)
	}
	if p.Ciel.Base != 0 || p.Ciel.Hauteur != 7 || !approxProfondeur(p.Ciel.Couleur[0], 0.430812) || p.Ciel.Intensite != 1 || p.Ciel.RelatifCamera {
		t.Fatalf("sky %+v", p.Ciel)
	}
	if p.Sol != p.FoggSol {
		t.Fatalf("ground changed %+v", p.Sol)
	}
	// Dynamic Fog bits 3 and 4 clear: nothing is replaced, whatever the masks.
	q := litProfondeurFogg(foggRechargeProfondeur(), 0)
	remplaceProfondeurDwsg(&q, dwsgRechargeProfondeur(0xff, 0xff), 0, 0x03ff&^(dwsgBrouillSol|dwsgBrouillCiel))
	if q.remplace() || q.Ciel != q.FoggCiel || q.Sol != q.FoggSol {
		t.Fatalf("replaced without the flags %+v", q)
	}
}

func TestDepthFogExtras(t *testing.T) {
	raw := foggRechargeProfondeur()
	putF32(raw, foggOffSol+coucheOffEpaisseur, float32(math.NaN()))
	b := &Brouillard{Fogg: 0x6de4be75, Dwsg: 0xc4e7ef16, Profondeur: litProfondeurFogg(raw, 0)}
	scene := extrasEclairage(&MaillageMonde{Brouillard: b})
	f, ok := scene[CleBrouillardProfondeurGLB].(map[string]any)
	if !ok {
		t.Fatalf("no %s in %v", CleBrouillardProfondeurGLB, scene)
	}
	js, err := json.Marshal(f)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var back struct {
		Ground struct {
			Thickness float64 `json:"thickness"`
			Height    float64 `json:"height"`
		} `json:"ground"`
		Sky struct {
			Color []float64 `json:"color"`
		} `json:"sky"`
		Fogg uint32 `json:"fogg"`
	}
	if err := json.Unmarshal(js, &back); err != nil {
		t.Fatal(err)
	}
	if back.Ground.Thickness != 0 || back.Ground.Height != 30 || len(back.Sky.Color) != 3 || back.Fogg != 0x6de4be75 {
		t.Fatalf("exported %s", js)
	}
	if extrasBrouillardProfondeur(&Brouillard{}) != nil || extrasBrouillardProfondeur(nil) != nil {
		t.Fatal("a fog with no depth fog read exports a key")
	}
}

// TestDepthFogDwsgBias (fix/fog-bias): the drawn bias is the dwsg's +0x77C (Recharge -10), not the
// fogg's +0x10 (Recharge 0), read whatever the Dynamic Fog flags say; the fogg's is kept beside it.
func TestDepthFogDwsgBias(t *testing.T) {
	p := litProfondeurFogg(foggRechargeProfondeur(), 0)
	dwsg := dwsgRechargeProfondeur(0, 0)
	binary.LittleEndian.PutUint16(dwsg[dwsgOffBrouillDrapeaux:], 0) // no flag gates the bias
	putF32(dwsg, dwsgOffBiaisProfondeur, -10)
	litBiaisDwsg(&p, dwsg, 0)
	if !p.BiaisDwsg || p.Biais != -10 || p.FoggBiais != 0 {
		t.Fatalf("bias %+v", p)
	}
	scene := extrasEclairage(&MaillageMonde{Brouillard: &Brouillard{Fogg: 0x6de4be75, Profondeur: p}})
	f := scene[CleBrouillardProfondeurGLB].(map[string]any)
	if f["distanceBias"] != -10.0 || f["foggDistanceBias"] != 0.0 || f["dwsgDistanceBias"] != true {
		t.Fatalf("extras %v %v %v", f["distanceBias"], f["foggDistanceBias"], f["dwsgDistanceBias"])
	}
	// A root too short to hold +0x77C leaves the fogg's.
	q := litProfondeurFogg(foggRechargeProfondeur(), 0)
	litBiaisDwsg(&q, make([]byte, 0x700), 0)
	if q.BiaisDwsg || q.Biais != 0 {
		t.Fatalf("short root %+v", q)
	}
}
