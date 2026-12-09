package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// putRef writes a tag reference to `id` at offset o of b (GlobalID at refOffGlobalID).
func putRef(b []byte, o int, id uint32) {
	binary.LittleEndian.PutUint32(b[o+refOffGlobalID:], id)
}

// putF32 writes v at offset o of b.
func putF32(b []byte, o int, v float32) {
	binary.LittleEndian.PutUint32(b[o:], math.Float32bits(v))
}

// synthCfxs builds a made-up `cfxs` whose exposure block holds the given values; no game byte.
func synthCfxs(drapeaux uint16, exposition, minimum, maximum, decalage float32) []byte {
	racine := make([]byte, 1288)
	binary.LittleEndian.PutUint16(racine[cfxsOffDrapeaux:], drapeaux)
	putF32(racine, cfxsOffExposition, exposition)
	putF32(racine, cfxsOffChangement, 0.08)
	putF32(racine, cfxsOffMelange, 0.2)
	putF32(racine, cfxsOffMinimum, minimum)
	putF32(racine, cfxsOffMaximum, maximum)
	putF32(racine, cfxsOffLumAuto, 1)
	putF32(racine, cfxsOffDecalage, decalage)
	putF32(racine, cfxsOffCiel, -2.5)
	return synthTagHimap([][]byte{racine})
}

// TestLitExpositionCfxs: the exposure block is read at its offsets; a root too short is an error.
func TestLitExpositionCfxs(t *testing.T) {
	r, err := litExpositionCfxs(synthCfxs(0x52, 3.5, 1, 5, 0.5))
	if err != nil {
		t.Fatal(err)
	}
	want := ReglagesExposition{Drapeaux: 0x52, Exposition: 3.5, ChangementMax: float64(float32(0.08)), VitesseMelange: float64(float32(0.2)),
		Minimum: 1, Maximum: 5, LuminositeAuto: 1, Decalage: 0.5, DecalageCiel: -2.5}
	if r != want {
		t.Fatalf("read %+v, want %+v", r, want)
	}
	if !r.Declaree() {
		t.Fatal("a block without the use-default flag reads as not declared")
	}
	if r, _ := litExpositionCfxs(synthCfxs(ExpositionParDefaut|0x50, 1, 0, 0, 0)); r.Declaree() {
		t.Fatal("a block with the use-default flag reads as declared")
	}
	if _, err := litExpositionCfxs(synthTagHimap([][]byte{make([]byte, cfxsFinExposition-1)})); err == nil {
		t.Fatal("a truncated cfxs root was accepted")
	}
}

// TestSensibiliteCfxs: the auto exposure sensitivity is read at +0x38/+0x3C and exported as
// `sensitivity`; a block that says "use default" keeps its own value when no default is readable.
func TestSensibiliteCfxs(t *testing.T) {
	racine := make([]byte, 1288)
	binary.LittleEndian.PutUint16(racine[cfxsOffSensibiliteDrapeaux:], 0)
	putF32(racine, cfxsOffSensibilite, 0.5)
	raw := synthTagHimap([][]byte{racine})
	drapeaux, v, ok := sensibiliteCfxs(raw)
	if !ok || drapeaux != 0 || v != 0.5 {
		t.Fatalf("read flags %#x value %v ok %v, want 0 0.5 true", drapeaux, v, ok)
	}
	s := resoutSensibilite(raw, nil)
	if s == nil || *s != 0.5 {
		t.Fatalf("resolved %v, want 0.5", s)
	}
	m := extrasExposition(&ReglagesExposition{Drapeaux: 0x54, Maximum: 4, Sensibilite: s})
	if m["sensitivity"] != 0.5 {
		t.Fatalf("exported sensitivity %v, want 0.5", m["sensitivity"])
	}
	if _, _, ok := sensibiliteCfxs(synthTagHimap([][]byte{make([]byte, cfxsOffSensibilite)})); ok {
		t.Fatal("a root too short for the sensitivity was accepted")
	}
}

// TestLitCameraLigS: the camera settings reference sits at +0x18 of the LigS root; an empty
// reference is 0.
func TestLitCameraLigS(t *testing.T) {
	racine := make([]byte, 0x60)
	putRef(racine, ligsOffCamera, 0x342d2e08)
	if id, err := litCameraLigS(synthTagHimap([][]byte{racine})); err != nil || id != 0x342d2e08 {
		t.Fatalf("cfxs %#x, %v", id, err)
	}
	putRef(racine, ligsOffCamera, referenceVide)
	if id, err := litCameraLigS(synthTagHimap([][]byte{racine})); err != nil || id != 0 {
		t.Fatalf("empty reference: cfxs %#x, %v", id, err)
	}
}

// TestLitNiveauReglages: a structure's lighting variant names its stlm at +0x04 and its LigS at
// +0x20.
func TestLitNiveauReglages(t *testing.T) {
	racine := make([]byte, 0xC70)
	binary.LittleEndian.PutUint32(racine[levlChampStructures+compteTagBlock:], 1)
	putRef(racine, levlOffEtatDuMonde, 0x341cdae8)
	structure := make([]byte, levlStrideStructure)
	putRef(structure, levlStructureOffBSP, 0x11111111)
	binary.LittleEndian.PutUint32(structure[levlStructureChampLum+compteTagBlock:], 1)
	lumiere := make([]byte, levlStrideLumiere)
	putRef(lumiere, levlLumiereOffSTLM, 0x71b5bd28)
	putRef(lumiere, levlLumiereOffLigS, 0x84e3f02c)
	tag := synthTagHimap([][]byte{racine, structure, lumiere},
		synthLien{1, 0, levlChampStructures}, synthLien{2, 1, levlStructureChampLum})
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		t.Fatal(err)
	}
	n, err := litNiveau(ti)
	if err != nil {
		t.Fatal(err)
	}
	want := []StructureNiveau{{BSP: 0x11111111, LumiereStatique: 0x71b5bd28, ReglagesLumiere: 0x84e3f02c}}
	if n.EtatDuMonde != 0x341cdae8 || !slices.Equal(n.Structures, want) {
		t.Fatalf("read %+v", n)
	}
}

// TestModulesReglages: the `any` copies of the map's modules first, then `any/globals`, each once.
func TestModulesReglages(t *testing.T) {
	deploy := t.TempDir()
	fichier := func(parts ...string) string {
		p := filepath.Join(append([]string{deploy}, parts...)...)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, nil, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	pc := fichier("pc", "levels", "multi", "forest", "forest.module")
	defs := fichier("any", "levels", "multi", "forest", "forest.module")
	common := fichier("any", "globals", "common.module")
	globals := fichier("any", "globals", "globals.module")
	got := modulesReglages(pc, pc)
	if want := []string{defs, common, globals}; !slices.Equal(got, want) {
		t.Fatalf("modules %v, want %v", got, want)
	}
}

// TestLitExpositionSansReglages: a structure naming no LigS has no exposure, and no module is
// opened.
func TestLitExpositionSansReglages(t *testing.T) {
	if _, err := LitExposition(SourcesLumiere{}); !errors.Is(err, ErrSansExposition) {
		t.Fatalf("err %v, want ErrSansExposition", err)
	}
}

// TestEcritGLBExposition: a declared exposure goes out in scenes[0].extras.levelupExposure as
// stored, next to the sun; an undeclared one (use default) does not.
func TestEcritGLBExposition(t *testing.T) {
	extras := func(r *ReglagesExposition) map[string]json.RawMessage {
		m := &MaillageMonde{
			Structure:  GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}, Indices: map[uint32][]uint32{0: {0, 1, 2}}},
			Soleil:     &Soleil{Direction: soleilRecharge, Intensite: 9, AvecIntensite: true},
			Exposition: r,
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
	ex := extras(&ReglagesExposition{Drapeaux: 0x54, Exposition: 1, Minimum: -5, Maximum: 5, Decalage: 0.5, ChangementMax: 0.005, VitesseMelange: 0.05, LuminositeAuto: 0.1, DecalageCiel: 0.25})
	if ex[CleSoleilGLB] == nil {
		t.Fatal("the sun is gone")
	}
	var e struct {
		Exposure, Offset, Min, Max                        float64
		AutoTarget                                        bool
		Flags                                             uint16
		MaxChange, BlendSpeed, TargetLuminance, SkyOffset float64
	}
	if err := json.Unmarshal(ex[CleExpositionGLB], &e); err != nil {
		t.Fatalf("%s: %v", ex[CleExpositionGLB], err)
	}
	if e.Exposure != 1 || e.Offset != 0.5 || e.Min != -5 || e.Max != 5 || !e.AutoTarget || e.Flags != 0x54 || e.MaxChange != 0.005 || e.BlendSpeed != 0.05 || e.TargetLuminance != 0.1 || e.SkyOffset != 0.25 {
		t.Fatalf("levelupExposure %s", ex[CleExpositionGLB])
	}
	if ex := extras(&ReglagesExposition{Drapeaux: ExpositionParDefaut}); ex[CleExpositionGLB] != nil {
		t.Fatalf("undeclared exposure written: %s", ex[CleExpositionGLB])
	}
}
