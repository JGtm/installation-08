// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/camera_fx_test.go (infinite-library 250aee0, 2026-11-22).
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
)

// synthBloom is a made-up set of bloom blocks (no game byte): flags per block, then the values.
type synthBloom struct {
	drapeaux                         [6]uint16
	eclat, seuil, ambiant, intensite float32
	couches, teinte                  [3]float32
}

// put writes the bloom blocks into a cfxs root.
func (b synthBloom) put(racine []byte) {
	offs := [6]int{cfxsOffBloomEclat, cfxsOffBloomSeuil, cfxsOffBloomAmbiant, cfxsOffBloomIntensite,
		cfxsOffBloomCouches, cfxsOffBloomTeinte}
	for i, o := range offs {
		binary.LittleEndian.PutUint32(racine[o:], 0xbcbc0000|uint32(b.drapeaux[i]))
	}
	putF32(racine, cfxsOffBloomEclat+cfxsOffValeurBloc, b.eclat)
	putF32(racine, cfxsOffBloomSeuil+cfxsOffValeurBloc, b.seuil)
	putF32(racine, cfxsOffBloomAmbiant+cfxsOffValeurBloc, b.ambiant)
	putF32(racine, cfxsOffBloomIntensite+cfxsOffValeurBloc, b.intensite)
	for k := range 3 {
		putF32(racine, cfxsOffBloomCouches+cfxsOffValeurBloc+4*k, b.couches[k])
		putF32(racine, cfxsOffBloomTeinte+cfxsOffValeurBloc+4*k, b.teinte[k])
	}
}

// synthCameraFXCfxs builds a made-up `cfxs` whose fields past the exposure block hold the given
// values; no game byte.
func synthCameraFXCfxs(ssaoradius, ssaointensite, autoemission float32, bloom synthBloom) []byte {
	racine := make([]byte, 1288)
	putF32(racine, cfxsOffSsaoradius, ssaoradius)
	putF32(racine, cfxsOffSsaointensite, ssaointensite)
	putF32(racine, cfxsOffAutoEmission, autoemission)
	bloom.put(racine)
	putRef(racine, cfxsOffPostEffet, 0x0029f20a)
	putRef(racine, cfxsOffLUT1, 0xbba3c6c3)
	putRef(racine, cfxsOffLUT2, 0x00404fb1)
	return synthTagHimap([][]byte{racine})
}

// behemothLike is a level bloom with its own values on every block (a tinted, layered bloom).
var behemothLike = synthBloom{eclat: 0.2, seuil: 1.45, ambiant: 0.1, intensite: 0.5,
	couches: [3]float32{1, 0.3, 0.1}, teinte: [3]float32{0.65, 0.83, 1}}

// TestLitCameraFXCfxs: the fields past the exposure block are read at their census offsets; the
// bloom blocks at their Z-15 offsets, each value 4 bytes after its block's flags; the references
// are their GlobalIDs (0 when empty); a root too short is an error.
func TestLitCameraFXCfxs(t *testing.T) {
	r, err := litCameraFXCfxs(synthCameraFXCfxs(0.05, 0.3, 1, behemothLike))
	if err != nil {
		t.Fatal(err)
	}
	f := func(v float32) float64 { return float64(v) }
	wantBloom := ReglagesBloom{Eclat: f(0.2), Seuil: f(1.45), Ambiant: f(0.1), Intensite: 0.5,
		Couches: [3]float64{1, f(0.3), f(0.1)}, Teinte: [3]float64{f(0.65), f(0.83), 1}}
	b := r.Bloom
	b.Source = nil
	if !reflect.DeepEqual(b, wantBloom) {
		t.Fatalf("bloom %+v, want %+v", b, wantBloom)
	}
	for _, k := range clesBloom {
		if r.Bloom.Source[k] != BloomDuNiveau {
			t.Errorf("bloom %s from %q, want %q", k, r.Bloom.Source[k], BloomDuNiveau)
		}
	}
	r.Bloom = ReglagesBloom{}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the reflection block has its own test
	// (camera_fx_reflections_test.go).
	r.Reflexions = nil
	want := ReglagesCameraFX{Ssaoradius: f(0.05), Ssaointensite: f(0.3), AutoEmission: 1,
		LUT1: 0xbba3c6c3, LUT2: 0x00404fb1, PostEffet: 0x0029f20a}
	if !reflect.DeepEqual(r, want) {
		t.Fatalf("read %+v, want %+v", r, want)
	}
	racine := make([]byte, 1288)
	if r, err := litCameraFXCfxs(synthTagHimap([][]byte{racine})); err != nil || r.LUT1 != 0 || r.LUT2 != 0 || r.PostEffet != 0 {
		t.Fatalf("empty references: %+v, %v", r, err)
	}
	putRef(racine, cfxsOffLUT1, referenceVide)
	if r, err := litCameraFXCfxs(synthTagHimap([][]byte{racine})); err != nil || r.LUT1 != 0 {
		t.Fatalf("sentinel reference: LUT1 %#x, %v", r.LUT1, err)
	}
	if _, err := litCameraFXCfxs(synthTagHimap([][]byte{make([]byte, cfxsFinCameraFX-1)})); err == nil {
		t.Fatal("a truncated cfxs root was accepted")
	}
}

// TestResoutBloom: a "use default" block takes the default cfxs's block when that one carries its
// own values, keeps its stored value when the default's block is itself "use default" or there is
// no default, and a block with its own values keeps them.
func TestResoutBloom(t *testing.T) {
	read := func(b synthBloom) blocsBloom {
		raw := synthCameraFXCfxs(0, 0, 1, b)
		a, err := racineCfxs(raw)
		if err != nil {
			t.Fatal(err)
		}
		return litBlocsBloom(raw, a)
	}
	// A menu-like level: every block "use default", fixed bits as on the installation.
	niveau := behemothLike
	niveau.drapeaux = [6]uint16{0x01, 0x11, 0x01, 0x01, 0x01, 0x11}
	niveau.couches = [3]float32{1, 0.3, 0.1}
	// A default-like cfxs: its own values on all but the threshold.
	defaut := synthBloom{drapeaux: [6]uint16{0, 0x11, 0, 0, 0, 0x10}, eclat: 0.1, seuil: 1, ambiant: 0,
		intensite: 1, couches: [3]float32{0.3, 0.5, 0.7}, teinte: [3]float32{1, 1, 1}}
	d := read(defaut)
	r := resoutBloom(read(niveau), &d, 0x5d)
	f := func(v float32) float64 { return float64(v) }
	if r.Eclat != f(0.1) || r.Ambiant != 0 || r.Intensite != 1 || r.Couches != [3]float64{f(0.3), 0.5, f(0.7)} ||
		r.Teinte != [3]float64{1, 1, 1} {
		t.Fatalf("defaulted blocks not taken from the default: %+v", r)
	}
	if r.Seuil != f(1.45) || r.Source["threshold"] != BloomStocke {
		t.Fatalf("threshold %v from %q, want the stored 1.45 (default's block is itself default)", r.Seuil, r.Source["threshold"])
	}
	if r.Source["highlight"] != BloomDuDefaut || r.Defaut != 0x5d {
		t.Fatalf("source %v, default %#x", r.Source, r.Defaut)
	}
	if r := resoutBloom(read(niveau), nil, 0); r.Eclat != f(0.2) || r.Source["highlight"] != BloomStocke || r.Defaut != 0 {
		t.Fatalf("without a default the stored values stay: %+v", r)
	}
}

// TestCfxsDesGlobaux: the default cfxs is the first typed `cfxs` reference of the globals; a value
// equal to a GlobalID without the fourCC beside it, or an empty reference, is not one.
func TestCfxsDesGlobaux(t *testing.T) {
	matg := make([]byte, 0x80)
	binary.LittleEndian.PutUint32(matg[0x10:], 0x0000005d) // no fourCC beside it
	binary.LittleEndian.PutUint32(matg[0x20:], referenceVide)
	copy(matg[0x20+refOffGroupe:], "sxfc")
	binary.LittleEndian.PutUint32(matg[0x40:], 0x00004a68)
	copy(matg[0x40+refOffGroupe:], "sxfc")
	if id := cfxsDesGlobaux(matg); id != 0x00004a68 {
		t.Fatalf("default cfxs %#x, want 0x4a68", id)
	}
	if id := cfxsDesGlobaux(make([]byte, 0x40)); id != 0 {
		t.Fatalf("a matg without a cfxs reference named %#x", id)
	}
}

// TestLitCameraFXSansReglages: a structure naming no LigS has no camera settings, and no module
// is opened.
func TestLitCameraFXSansReglages(t *testing.T) {
	if _, err := LitCameraFX(SourcesLumiere{}); !errors.Is(err, ErrSansExposition) {
		t.Fatalf("err %v, want ErrSansExposition", err)
	}
}

// TestEcritGLBCameraFX: the camera settings go out in scenes[0].extras.levelupCameraFX as stored
// when read, the bloom under "bloom"; a mesh without them publishes no such key.
func TestEcritGLBCameraFX(t *testing.T) {
	extras := func(r *ReglagesCameraFX) map[string]json.RawMessage {
		m := &MaillageMonde{
			Structure: GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}},
			CameraFX:  r,
		}
		var buf bytes.Buffer
		if err := EcritGLB(&buf, m, "test", nil); err != nil {
			t.Fatal(err)
		}
		b := buf.Bytes()
		n := int(binary.LittleEndian.Uint32(b[12:]))
		var doc struct {
			Scenes []struct {
				Extras map[string]json.RawMessage `json:"extras"`
			} `json:"scenes"`
		}
		if err := json.Unmarshal(bytes.TrimRight(b[20:20+n], " "), &doc); err != nil {
			t.Fatal(err)
		}
		return doc.Scenes[0].Extras
	}
	ex := extras(&ReglagesCameraFX{Ssaoradius: 0.1, Ssaointensite: 0.3, AutoEmission: 1, LUT1: 0xd36fe5c5, LUT2: 0x00404fb1,
		Bloom: ReglagesBloom{Eclat: 0.1, Seuil: 1, Intensite: 1, Couches: [3]float64{0.3, 0.5, 0.7}, Teinte: [3]float64{1, 1, 1},
			Source: map[string]string{"highlight": BloomDuDefaut}, Defaut: 0x5d}})
	raw := ex[CleCameraFXGLB]
	if raw == nil {
		t.Fatal("no levelupCameraFX in the scene extras")
	}
	var fields struct {
		Ssaoradius, Ssaointensity, Selfillumination float64
		Lut1, Lut2                                  uint32
		Bloom                                       struct {
			Highlight, Threshold, Ambient, Intensity float64
			Layers, Tint                             []float64
			Source                                   map[string]string
			DefaultCfxs                              uint32
		}
	}
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("%s: %v", CleCameraFXGLB, err)
	}
	b := fields.Bloom
	if fields.Ssaoradius != 0.1 || fields.Ssaointensity != 0.3 || fields.Selfillumination != 1 ||
		fields.Lut1 != 0xd36fe5c5 || fields.Lut2 != 0x00404fb1 || b.Highlight != 0.1 || b.Threshold != 1 ||
		b.Intensity != 1 || len(b.Layers) != 3 || b.Layers[2] != 0.7 || len(b.Tint) != 3 ||
		b.Source["highlight"] != BloomDuDefaut || b.DefaultCfxs != 0x5d {
		t.Fatalf("levelupCameraFX %s", raw)
	}
	if ex := extras(nil); ex[CleCameraFXGLB] != nil {
		t.Fatalf("camera settings written for a mesh without them: %s", ex[CleCameraFXGLB])
	}
}
