// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE: synthetic tests for layer reflectance and GLB extras.
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"math"
	"testing"
)

func TestLayerReflectance(t *testing.T) {
	data := make([]byte, 128)
	binary.LittleEndian.PutUint32(data[68:], math.Float32bits(0.02))
	params := ParametresShader{nomsF0[0]: 68, nomsCouches[0].couleur: 96}
	pp := postprocessLu{constantes: data, textures: map[int]uint32{96: 1}}
	for _, shader := range []uint32{0x7a8173f8, 0x3c7906af} {
		got := couchesDuMateriau(shader, func(uint32) ParametresShader { return params }, pp)
		if got == nil || got.Couches[0].F0 == nil || *got.Couches[0].F0 != 0.02 {
			t.Fatalf("diffuse %x: %+v", shader, got)
		}
	}
	params[nomsCouches[1].couleur] = 100
	params[nomsF0[1]] = 72
	params[nomsF0Actifs[1][0]] = 76
	pp.textures[100] = 2
	binary.LittleEndian.PutUint32(data[72:], math.Float32bits(0.03))
	got := couchesDeNiveau(params, pp)
	if got.Couches[0].F0 == nil || *got.Couches[0].F0 != 0.02 || got.Couches[1].F0 != nil {
		t.Fatalf("disabled layer: %+v", got.Couches)
	}
	binary.LittleEndian.PutUint32(data[76:], 1)
	got = couchesDeNiveau(params, pp)
	if got.Couches[1].F0 == nil || *got.Couches[1].F0 != 0.03 {
		t.Fatalf("enabled layer: %+v", got.Couches[1])
	}
	delete(params, nomsF0Actifs[1][0])
	binary.LittleEndian.PutUint32(data[72:], 0)
	got = couchesDeNiveau(params, pp)
	if got.Couches[1].F0 == nil || *got.Couches[1].F0 != 0 {
		t.Fatalf("declared zero: %+v", got.Couches[1])
	}
	cg := &couchesGLB{}
	desc, err := cg.couche(&gltfDoc{}, &tamponGLB{}, got.Couches[1], nil, sansDecoupe{}, false)
	if err != nil || desc.couche["f0"] != float32(0) {
		t.Fatalf("zero extras: %v, %v", desc.couche, err)
	}
	desc, err = cg.couche(&gltfDoc{}, &tamponGLB{}, Couche{}, nil, sansDecoupe{}, false)
	if _, ok := desc.couche["f0"]; err != nil || ok {
		t.Fatalf("absent extras: %v, %v", desc.couche, err)
	}
}

// TestLectureSpeculaire (infinite-library 4aacabf, couches_speculaire_test.go): the template's
// layers read their F0 (cut by enable_ior), their roughness as control x white + black, the
// base's constant roughness, and the switches, which reach the GLB.
func TestLectureSpeculaire(t *testing.T) {
	c := make([]byte, 256)
	pose := func(o int, v float32) { binary.LittleEndian.PutUint32(c[o:], math.Float32bits(v)) }
	pose(0, 0.04)                            // layer1_ior
	pose(4, 0.2125)                          // layer1_base_roughness
	pose(8, 1)                               // layer1_metallic
	pose(12, 0.02)                           // layer2_ior
	binary.LittleEndian.PutUint32(c[16:], 0) // layer2_enable_ior: off
	binary.LittleEndian.PutUint32(c[20:], 0) // layer2_enable_roughness: off
	binary.LittleEndian.PutUint32(c[24:], 1) // layer2_enable_metallic: on
	pose(28, -0.4)                           // layer2_roughness_white
	pose(32, 0.9)                            // layer2_roughness_black
	pose(36, 0.03)                           // layer3_ior, no switch declared
	p := ParametresShader{
		nomsCouches[0].controle: 100, nomsCouches[1].controle: 104, nomsCouches[2].controle: 108,
		nomsF0[0]: 0, nomRugositeBase: 4, nomsMatiere[0][2]: 8,
		nomsF0[1]: 12, nomsF0Actifs[1][0]: 16, nomsF0Actifs[1][1]: 20, nomsF0Actifs[1][2]: 24,
		nomsMatiere[1][0]: 28, nomsMatiere[1][1]: 32, nomsF0[2]: 36,
	}
	got := couchesDeNiveau(p, postprocessLu{constantes: c, textures: map[int]uint32{100: 1, 104: 2, 108: 3}})
	if got == nil || len(got.Couches) != 3 {
		t.Fatalf("couches %+v", got)
	}
	k0, k1, k2 := got.Couches[0], got.Couches[1], got.Couches[2]
	// The fixture's layer 0 declares only its control map (no color, no metal): litMatiereBase
	// reads the constant roughness, metal 0.
	if k0.F0 == nil || *k0.F0 != 0.04 || k0.Matiere == nil || *k0.Matiere != (MatiereCouche{Blanc: 0.2125, Noir: 0.2125}) {
		t.Fatalf("base %+v %+v", k0.F0, k0.Matiere)
	}
	if k1.F0 != nil || !k1.SansRugosite || k1.SansMetal {
		t.Fatalf("layer 2 switches: f0 %v sansRugosite %v sansMetal %v", k1.F0, k1.SansRugosite, k1.SansMetal)
	}
	if k1.Matiere == nil || k1.Matiere.Blanc != float32(-0.4)+float32(0.9) || k1.Matiere.Noir != 0.9 || k1.Matiere.Metal != 0 {
		t.Fatalf("layer 2 matiere %+v (white is a slope: 0.9 - 0.4 at control 1; no metallic declared)", k1.Matiere)
	}
	if k2.F0 == nil || *k2.F0 != 0.03 || k2.SansRugosite || k2.SansMetal {
		t.Fatalf("layer 3 %+v", k2)
	}
	doc, bin, g := &gltfDoc{}, &tamponGLB{}, &gltfMaterial{Extras: map[string]any{}}
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	if err := (&couchesGLB{}).applique(doc, bin, g, got, map[uint32]Texture{1: {Image: img}, 2: {Image: img}, 3: {Image: img}}, nil); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(g.Extras)
	for _, want := range []string{`"f0":0.04`, `"sansRugosite":true`, `"f0":0.03`} {
		if !bytes.Contains(raw, []byte(want)) {
			t.Errorf("export lacks %s: %s", want, raw)
		}
	}
	if bytes.Contains(raw, []byte(`"sansMetal"`)) {
		t.Errorf("sansMetal exported though layer 2's switch is on: %s", raw)
	}
}
