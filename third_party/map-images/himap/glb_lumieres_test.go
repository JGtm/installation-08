// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE: synthetic scenario gate and near-window coverage.
package himap

import (
	"encoding/binary"
	"image"
	"testing"
)

func TestScenarioLightGate(t *testing.T) {
	tag := make([]byte, 0x2000)
	ti := tagInfo{tag: tag, blockTab: 0, structTab: 0x100, structs: 5}
	put := func(o, v int) { binary.LittleEndian.PutUint32(tag[o:], uint32(v)) }
	block := func(i, off, size int) { put(i*16, size); binary.LittleEndian.PutUint64(tag[i*16+8:], uint64(off)) }
	link := func(i, parent, field, target int) {
		o := ti.structTab + i*32
		binary.LittleEndian.PutUint16(tag[o+0x10:], 1)
		put(o+0x14, target)
		put(o+0x18, parent)
		put(o+0x1c, field)
	}
	block(0, 0x300, 0xc70)
	block(1, 0x1000, levlStrideStructure)
	block(2, 0x1100, levlStrideLumiere)
	block(3, 0x1200, 4)
	block(4, 0x1300, 3*lumiereTaille)
	link(1, 0, levlChampStructures, 1)
	link(2, 1, levlStructureChampLum, 2)
	link(3, 2, levlLumiereChampIndices, 3)
	link(4, 0, levlOffLumieres, 4)
	put(0x300+levlChampStructures+compteTagBlock, 1)
	put(0x300+levlOffLumieres+compteTagBlock, 3)
	put(0x1000+levlStructureOffBSP+refOffGlobalID, 123)
	put(0x1000+levlStructureChampLum+compteTagBlock, 1)
	put(0x1100+levlLumiereChampIndices+compteTagBlock, 2)
	binary.LittleEndian.PutUint16(tag[0x1200:], 1)
	binary.LittleEndian.PutUint16(tag[0x1202:], 2)
	tag[0x1300+lumOffActive] = 1
	tag[0x1300+lumiereTaille+lumOffActive] = 1
	lights, count, err := litLumieresScenario(ti, 123)
	if err != nil || count != 2 || len(lights) != 1 {
		t.Fatalf("indexed %d, lights %d, error %v", count, len(lights), err)
	}
	tag[0x1300+2*lumiereTaille+lumOffActive] = 1
	lights, count, err = litLumieresScenario(ti, 123)
	if err != nil || count != 2 || len(lights) != 2 {
		t.Fatalf("indexed %d, lights %d, error %v", count, len(lights), err)
	}
	lights, count, err = litLumieresScenario(ti, 456)
	if err != nil || count != 0 || len(lights) != 0 {
		t.Fatalf("other BSP: indexed %d, lights %d, error %v", count, len(lights), err)
	}
}

func TestExtrasLightFogIntensity(t *testing.T) {
	out := extrasLumieres([]Lumiere{
		{Type: LumiereProjecteur, Energie: 1.25, Portee: 2, ConeInterieur: 45, ConeExterieur: 60, Brouillard: 7},
		{Type: LumiereOmni, Energie: 4, Portee: 5},
		{Type: LumierePlane, Energie: 1, Portee: 1, Brouillard: 3},
	}, nil)
	if len(out) != 2 {
		t.Fatalf("%d lights published, want 2", len(out))
	}
	if out[0]["type"] != "spot" || out[0]["fogIntensity"] != 7.0 {
		t.Fatalf("spot light: %v", out[0])
	}
	if _, ok := out[1]["fogIntensity"]; ok {
		t.Fatalf("omni light at 0 publishes fogIntensity: %v", out[1])
	}
}

func TestExtrasLightNear(t *testing.T) {
	out := extrasLumieres([]Lumiere{{Type: LumiereProjecteur, DebutProche: 1.5, LargeurProche: 2, DebutLointain: 2.5}, {Type: LumiereOmni}, {Type: LumierePlane}}, nil)
	if len(out) != 2 || out[0]["near"] != [2]float64{1.5, 2.5} || out[0]["farStart"] != 2.0 || out[1]["near"] != [2]float64{} {
		t.Fatalf("lights: %v", out)
	}
}

// TestExtrasLightIntensityFunction (LOCAL-CHANGE, onyx/nit-light): a constant Intensity Function
// (min = max) and a dimmer under 0.06 read as it is fold into the energy; a periodic one is
// published with its period; a light without functions keeps its energy (Streets' 504 of 509).
func TestExtrasLightIntensityFunction(t *testing.T) {
	trois := FonctionJeu{Type: fonctionConstante, Min: 3, Max: 3}
	ecart := FonctionJeu{Type: fonctionConstante, Min: 2, Max: 1}
	errance := FonctionJeu{Type: fonctionPeriodique, Min: 2, Max: 1, Periodiques: []Periodique{{Onde: 10, Frequence: 0.7, Max: 1}}}
	out := extrasLumieres([]Lumiere{
		{Type: LumiereProjecteur, Energie: 5, Intensite: &trois, GradateurDirect: true, Gradateur: 1},
		{Type: LumiereOmni, Energie: 30, Intensite: &errance, PeriodeIntensite: 2, GradateurDirect: true, Gradateur: 1},
		{Type: LumiereOmni, Energie: 4, Intensite: &ecart},
		{Type: LumiereOmni, Energie: 4, GradateurDirect: true, Gradateur: 0.05},
		{Type: LumiereOmni, Energie: 4, Gradateur: 0.05},
	}, nil)
	if len(out) != 5 {
		t.Fatalf("%d lights", len(out))
	}
	for i, want := range []float64{15, 30, 4, 0, 4} {
		if out[i]["energy"] != want {
			t.Errorf("light %d energy %v, want %v", i, out[i]["energy"], want)
		}
	}
	f, ok := out[1]["intensityFunction"].(map[string]any)
	if !ok || f["period"] != 2.0 || f["fonction"].(FonctionJeu).Periodiques[0].Onde != 10 {
		t.Errorf("periodic light: %v", out[1])
	}
	for _, i := range []int{0, 2, 3, 4} {
		if _, ok := out[i]["intensityFunction"]; ok {
			t.Errorf("light %d publishes an intensity function: %v", i, out[i])
		}
	}
}

// TestExtrasLumieresGobos (LOCAL-CHANGE, onyx, infinite-library 76c8ae9): a spot with a decoded
// gobo carries its texture index, added once across spots sharing the same GobS; omni lights,
// spots without gobos, and spots whose gobo failed to decode carry no texture.
func TestExtrasLumieresGobos(t *testing.T) {
	doc := &gltfDoc{}
	bin := &tamponGLB{}
	img := image.NewNRGBA(image.Rect(0, 0, 4, 4))
	gobos := map[uint32]*image.NRGBA{0x90cb3bd4: img}
	out := extrasLumieres([]Lumiere{
		{Type: LumiereProjecteur, Gobos: 0x90cb3bd4},
		{Type: LumiereProjecteur, Gobos: 0x90cb3bd4},
		{Type: LumiereOmni, Gobos: 0x90cb3bd4},
		{Type: LumiereProjecteur},
		{Type: LumiereProjecteur, Gobos: 0x12345678},
	}, texturesGobos(doc, bin, gobos))
	if len(out) != 5 {
		t.Fatalf("%d lights published, want 5", len(out))
	}
	t0, ok0 := out[0]["texture"]
	t1, ok1 := out[1]["texture"]
	if !ok0 || !ok1 || t0 != t1 {
		t.Fatalf("spots sharing one gobo: %v %v", out[0], out[1])
	}
	for i := 2; i < 5; i++ {
		if _, ok := out[i]["texture"]; ok {
			t.Fatalf("light %d carries texture: %v", i, out[i])
		}
	}
	if len(doc.Textures) != 1 {
		t.Fatalf("%d textures added, want 1", len(doc.Textures))
	}
	if texturesGobos(doc, bin, nil) != nil {
		t.Fatal("expected nil gobo lookup when map is nil")
	}
}

// TestBitmapDuGobo (LOCAL-CHANGE, onyx, infinite-library 76c8ae9): reads a single-record GobS and
// refuses a multi-record GobS.
func TestBitmapDuGobo(t *testing.T) {
	rec := make([]byte, gobsStride)
	putRef(rec, gobsOffRef, 0xcda4f4dd)
	g := gobsOffRef + refOffGlobalID
	copy(rec[g+refOffGroupe:], []byte{'m', 't', 'i', 'b'})
	gobs := func(n int) []byte {
		root := make([]byte, 0x28)
		binary.LittleEndian.PutUint32(root[gobsOffBitmaps+compteTagBlock:], uint32(n))
		var recs []byte
		for i := 0; i < n; i++ {
			recs = append(recs, rec...)
		}
		return synthTagHimap([][]byte{root, recs}, synthLien{cible: 1, parent: 0, champ: gobsOffBitmaps})
	}
	id, err := BitmapDuGobo(gobs(1))
	if err != nil || id != 0xcda4f4dd {
		t.Fatalf("bitmap %#x, %v", id, err)
	}
	if _, err := BitmapDuGobo(gobs(3)); err == nil {
		t.Fatal("three-record GobS accepted")
	}
}
