// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.
package himap

import (
	"encoding/binary"
	"encoding/json"
	"testing"
)

// synthReflexionsCfxs builds a made-up `cfxs` root (no game byte) whose deferred reflection
// block holds the values of the installation's default `cfxs` 0000005d, under block flags
// `drapeaux`, with SSR Enabled set on Ultra only.
func synthReflexionsCfxs(drapeaux uint16) []byte {
	racine := make([]byte, 1288)
	binary.LittleEndian.PutUint32(racine[cfxsOffReflexions:], 0xbcbc0000|uint32(drapeaux))
	binary.LittleEndian.PutUint32(racine[cfxsOffReflexionsFlags:], 1)
	putF32(racine, cfxsOffReflexionsIntensite, 1)
	putF32(racine, cfxsOffReflexionsPremiere, 0)
	putF32(racine, cfxsOffReflexionsFondu, 0.5)
	putF32(racine, cfxsOffReflexionsBord, 0.1)
	putF32(racine, cfxsOffReflexionsMip, 0.5)
	putF32(racine, cfxsOffReflexionsEpaisseur, 0.05)
	putF32(racine, cfxsOffSSRProche, 2)
	putF32(racine, cfxsOffSSRLoin, 30)
	putF32(racine, cfxsOffSSRRugosite, 0.5)
	putF32(racine, cfxsOffSSRTonemapForce, 0.25)
	putF32(racine, cfxsOffSSRTonemapPlafond, 8)
	racine[cfxsOffSSRActif+1+4*3] = 1
	return synthTagHimap([][]byte{racine})
}

// TestLitReflexions: every field at its offset, the SSR Enabled single-player flag per quality.
func TestLitReflexions(t *testing.T) {
	r, err := litCameraFXCfxs(synthReflexionsCfxs(0x30))
	if err != nil {
		t.Fatal(err)
	}
	g := r.Reflexions
	if g == nil {
		t.Fatal("no reflection block read")
	}
	f := func(v float32) float64 { return float64(v) }
	want := ReglagesReflexions{Drapeaux: 0x30, Differe: 1, Intensite: 1, IntensitePremiere: 0, FonduCube: 0.5,
		Bord: f(0.1), FlouMip: 0.5, Epaisseur: f(0.05), SSRProche: 2, SSRLoin: 30, SSRRugosite: 0.5,
		SSRTonemapForce: 0.25, SSRTonemapPlafond: 8, SSRActif: [4]bool{false, false, false, true}, Source: BloomDuNiveau}
	if *g != want {
		t.Fatalf("read %+v, want %+v", *g, want)
	}
}

// TestResoutReflexions: a level block keeps its values; a "use default" block takes the default's
// when the default carries its own, and keeps its stored values otherwise.
func TestResoutReflexions(t *testing.T) {
	niveau := ReglagesReflexions{Drapeaux: 0x11, Intensite: 2, FlouMip: 1}
	defaut := ReglagesReflexions{Drapeaux: 0x30, Intensite: 1, FlouMip: 0.5}
	if got := resoutReflexions(niveau, &defaut); got.Source != BloomDuDefaut || got.Intensite != 1 || got.FlouMip != 0.5 {
		t.Fatalf("use default with a default: %+v", got)
	}
	if got := resoutReflexions(niveau, nil); got.Source != BloomStocke || got.Intensite != 2 {
		t.Fatalf("use default without a default: %+v", got)
	}
	defaut.Drapeaux = 0x11
	if got := resoutReflexions(niveau, &defaut); got.Source != BloomStocke || got.Intensite != 2 {
		t.Fatalf("use default on a default that also says so: %+v", got)
	}
	niveau.Drapeaux = 0x30
	if got := resoutReflexions(niveau, &ReglagesReflexions{Intensite: 9}); got.Source != BloomDuNiveau || got.Intensite != 2 {
		t.Fatalf("level block: %+v", got)
	}
}

// TestExtrasReflexionsCamera: the published keys the viewer reads.
func TestExtrasReflexionsCamera(t *testing.T) {
	if extrasReflexionsCamera(nil) != nil {
		t.Fatal("extras for no block")
	}
	raw, err := json.Marshal(extrasReflexionsCamera(&ReglagesReflexions{Intensite: 1, IntensitePremiere: 0, FonduCube: 0.5, SSRLoin: 0, SSRRugosite: 0.5, Source: BloomDuDefaut}))
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Intensity, IntensityFirstPerson, FadeToCubemap, SsrFarFadeDistance, SsrRoughnessThreshold float64
		SsrEnabled                                                                                []bool
		Source                                                                                    string
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if got.Intensity != 1 || got.FadeToCubemap != 0.5 || got.SsrRoughnessThreshold != 0.5 || len(got.SsrEnabled) != 4 || got.Source != BloomDuDefaut {
		t.Fatalf("extras %s", raw)
	}
}
