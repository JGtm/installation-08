// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): synthetic test of the clump translucency reader.
package himap

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"math"
	"testing"
)

// TestTranslucidite: a clump shader that writes the translucency (bd7bb1c4) reads its constants
// by name, at the $Globals offsets of program 03dfe9db, with Live Fire's grass values (material
// 675a9576: libtool material, c[10] .. c[16]); they reach the GLB; a clump shader that does not
// write it (a8a4da32) gets none.
func TestTranslucidite(t *testing.T) {
	c := make([]byte, 272)
	pose := func(o int, v float32) { binary.LittleEndian.PutUint32(c[o:], math.Float32bits(v)) }
	pose(32, 0.15) // surface_color_top
	pose(168, 0.6)
	pose(172, 0.4)
	binary.LittleEndian.PutUint32(c[176:], 2)
	pose(180, 5)
	pose(184, 1)
	pose(188, 0.5)
	pose(256, 4)
	forme := nomsSurfaces[len(nomsSurfaces)-1] // the clump form: control 0x255bb2ea
	params := ParametresShader{
		forme.controle: 112, forme.haut: 32,
		nomThicknessRemapWhite: 168, nomThicknessRemapBlack: 172, nomTranslucencyColor: 176,
		nomTranslucencyFadeDistance: 180, nomTranslucencyMultiplierFar: 184,
		nomHeightBasedTranslucencyFade: 188, nomInstanceHeight: 256,
	}
	pp := postprocessLu{constantes: c, textures: map[int]uint32{112: 1}}
	lecteur := func(uint32) ParametresShader { return params }
	got := couchesDuMateriau(0xbd7bb1c4, lecteur, pp)
	want := Translucidite{Code: 2, EpaisseurBlanc: 0.6, EpaisseurNoir: 0.4, Fondu: 5, MultiplicateurLoin: 1, FonduHauteur: 0.5, HauteurInstance: 4}
	if got == nil || got.Translucidite == nil || *got.Translucidite != want {
		t.Fatalf("bd7bb1c4: %+v", got)
	}
	if other := couchesDuMateriau(0xa8a4da32, lecteur, pp); other == nil || other.Translucidite != nil {
		t.Fatalf("a8a4da32 writes no translucency: %+v", other)
	}
	delete(params, nomTranslucencyColor)
	if g := couchesDuMateriau(0xbd7bb1c4, lecteur, pp); g == nil || g.Translucidite != nil {
		t.Fatalf("no translucencyColor declared: %+v", g)
	}
	doc, bin, g := &gltfDoc{}, &tamponGLB{}, &gltfMaterial{Extras: map[string]any{}}
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	if err := (&couchesGLB{}).applique(doc, bin, g, got, map[uint32]Texture{1: {Image: img}}, nil); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(g.Extras)
	if !bytes.Contains(raw, []byte(`"translucidite":{"code":2,"epaisseur":[0.6,0.4],"fondu":5,"fonduHauteur":0.5,"hauteurInstance":4,"multiplicateurLoin":1}`)) {
		t.Errorf("export: %s", raw)
	}
}

// TestTranslucideForge: the Forge foliage shaders (feuillageForge). The bush (26d9cfc7, mat
// 6b25ba99: translucencyColor 1 @148, translucencyBackscatter 1 @156) reads its code and wrap share;
// the hanging roots (c248dbc8) take the G-buffer's constant byte (code 0, full wrap); both draw
// amount 0 (thickness 1) until the per-vertex weight is exported. Another shader gets none.
func TestTranslucideForge(t *testing.T) {
	c := make([]byte, 160)
	binary.LittleEndian.PutUint32(c[148:], 1)
	binary.LittleEndian.PutUint32(c[156:], math.Float32bits(1))
	params := ParametresShader{nomTranslucencyColor: 148, nomTranslucencyBackscatter: 156}
	lc := lecteurConstantes(c)
	if got := translucideForge(0x26d9cfc7, params, postprocessLu{}, lc); got == nil || *got != (Translucidite{Forge: true, Code: 1, Enveloppe: 1, EpaisseurNoir: 1}) {
		t.Fatalf("26d9cfc7: %+v", got)
	}
	binary.LittleEndian.PutUint32(c[156:], math.Float32bits(0.5))
	if got := translucideForge(0x26d9cfc7, params, postprocessLu{}, lc); got == nil || got.Enveloppe != float32(7)/15 {
		t.Fatalf("26d9cfc7 backscatter 0.5: %+v", got)
	}
	if got := translucideForge(0xc248dbc8, params, postprocessLu{}, lc); got == nil || *got != (Translucidite{Forge: true, Enveloppe: 1, EpaisseurNoir: 1}) {
		t.Fatalf("c248dbc8: %+v", got)
	}
	if got := translucideForge(0xbd7bb1c4, params, postprocessLu{}, lc); got != nil {
		t.Fatalf("a clump shader is not a Forge foliage shader: %+v", got)
	}
	// The bush's tint chain and transmission constants, at 26d9cfc7's declared bytes with mat
	// 6b25ba99's values (libtool material: c[8].w, c[0].y, c[17], c[18]; ColorTintMap slot 236).
	c2 := make([]byte, 300)
	pose := func(o int, v float32) { binary.LittleEndian.PutUint32(c2[o:], math.Float32bits(v)) }
	binary.LittleEndian.PutUint32(c2[148:], 1)
	pose(156, 1)
	pose(140, 0.23)
	pose(4, 3)
	for i, v := range []float32{0.17, 0.3, 0.1, 0.6, 100, 0} {
		pose(272+4*i, v)
	}
	full := ParametresShader{nomTranslucencyColor: 148, nomTranslucencyBackscatter: 156, nomTranslucencyWhite: 140, nomTranslucencyAOPower: 4,
		nomCarteTeinteEmplacement: 236, nomRedInfluence: 272, nomGreenInfluence: 276, nomBlueInfluence: 280,
		nomColorTintMultiplier: 284, nomWorldPositionScale: 288, nomDesaturationValue: 292}
	got := translucideForge(0x26d9cfc7, full, postprocessLu{textures: map[int]uint32{236: 0xa243d036}}, lecteurConstantes(c2))
	if got == nil || got.Blanc != 0.23 || got.Puissance != 3 || !got.normaleAlpha() || got.Teinte == nil {
		t.Fatalf("bush constants: %+v", got)
	}
	if te := *got.Teinte; te.Carte != 0xa243d036 || te.Influences != [3]float32{0.17, 0.3, 0.1} || te.Multiplicateur != 0.6 || te.Echelle != 100 || te.Desaturation != 0 || te.Transfo != transfoNeutre {
		t.Fatalf("tint chain: %+v", te)
	}
	raw, _ := json.Marshal(exportTranslucidite(&Translucidite{Forge: true, Code: 1, Enveloppe: 1, EpaisseurNoir: 1}))
	if string(raw) != `{"code":1,"enveloppe":1,"epaisseur":[0,1],"fondu":0,"fonduHauteur":0,"hauteurInstance":0,"multiplicateurLoin":0}` {
		t.Errorf("export: %s", raw)
	}
}
