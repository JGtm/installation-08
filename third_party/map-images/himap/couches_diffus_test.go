// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d): synthetic coverage for the Library material port.
package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestDiffusGabarit(t *testing.T) {
	c := make([]byte, 272)
	put := func(o int, values ...float32) {
		for i, v := range values {
			binary.LittleEndian.PutUint32(c[o+4*i:], math.Float32bits(v))
		}
	}
	put(72, 0.5)
	put(84, 0.9, 0.8, 0.7)
	put(7*tailleRegistre, 2, 2, 0, 0)
	g := nomsCouches[0]
	params := ParametresShader{g.couleur: 96, g.teinte: 84, g.normale: 128, g.controle: 160, g.intensiteNormale: 72}
	pp := postprocessLu{textures: map[int]uint32{96: 1, 128: 2, 160: 3}, transfos: map[int]int{96: 7, 128: -1, 160: -1}, constantes: c}
	read := func(uint32) ParametresShader { return params }
	for _, shader := range []uint32{0x7a8173f8, 0x3c7906af} {
		got := couchesDuMateriau(shader, read, pp)
		if got == nil || got.JeuUV != jeuUVDiffus || len(got.Couches) != 1 {
			t.Fatalf("shader %08x: %+v", shader, got)
		}
		k := got.Couches[0]
		if k.Bitmap != 1 || k.Normale != 2 || k.Controle != 3 || k.Teinte != [3]float32{0.9, 0.8, 0.7} || k.IntensiteNormale != 0.5 || k.Transfo.Echelle != [2]float32{2, 2} {
			t.Errorf("shader %08x: %+v", shader, k)
		}
		short := pp
		short.constantes = c[:64]
		if k := couchesDuMateriau(shader, read, short).Couches[0]; k.Teinte != [3]float32{1, 1, 1} || k.Normale != 2 {
			t.Errorf("short constants %08x: %+v", shader, k)
		}
	}
	for _, p := range []ParametresShader{nil, {g.couleur: 112, g.normale: 128, g.controle: 160}} {
		k := couchesDuMateriau(0x7a8173f8, func(uint32) ParametresShader { return p }, pp).Couches[0]
		if k.Bitmap != 1 || k.Normale != 0 || k.Controle != 0 || k.Teinte != [3]float32{1, 1, 1} || k.Transfo != transfoNeutre {
			t.Errorf("table fallback: %+v", k)
		}
	}
	if got := couchesDuMateriau(0x7a8173f8, nil, pp); got == nil || got.Couches[0].Normale != 0 {
		t.Errorf("nil shader reader: %+v", got)
	}
}

func TestFoliageAlternateNormal(t *testing.T) {
	params := ParametresShader{0xca775400: 36, 0x0d66c9ce: 8, 0xd014dac9: 12}
	pp := postprocessLu{textures: map[int]uint32{36: 1, 12: 2}}
	if k := couchesParNoms(params, pp).Couches[0]; k.Bitmap != 1 || k.Normale != 2 {
		t.Fatalf("alternate normal: %+v", k)
	}
	pp.textures[8] = 3
	if k := couchesParNoms(params, pp).Couches[0]; k.Normale != 3 {
		t.Fatalf("primary normal: %+v", k)
	}
}

// TestFoliageAtlasTint: Solitude's hanging roots (mat 7ee742a2, shader c248dbc8). The shader's own
// surface_color_map_texture entry (0x9d92f94d) holds texture index 0, so the color is read through
// the atlas alias at its slot byte (8), and its tint is surface_color_tint at byte 228.
func TestFoliageAtlasTint(t *testing.T) {
	params := ParametresShader{0x9d92f94d: 0, 0xca775400: 8, 0xd014dac9: 96, 0xf6746e7b: 228}
	c := make([]byte, 240)
	for i, f := range []float32{0.77582246, 0.6514058, 0.29613832} {
		binary.LittleEndian.PutUint32(c[228+4*i:], math.Float32bits(f))
	}
	pp := postprocessLu{textures: map[int]uint32{8: 0x8dd0d074, 96: 0x9728e6c9}, constantes: c}
	k := couchesParNoms(params, pp).Couches[0]
	if k.Sorte != CoucheCouleur || k.Bitmap != 0x8dd0d074 || k.Normale != 0x9728e6c9 {
		t.Fatalf("atlas layer: %+v", k)
	}
	if k.Teinte != [3]float32{0.77582246, 0.6514058, 0.29613832} {
		t.Fatalf("tint %v", k.Teinte)
	}
	// An atlas shader that declares no tint keeps white.
	delete(params, 0xf6746e7b)
	if k := couchesParNoms(params, pp).Couches[0]; k.Teinte != [3]float32{1, 1, 1} {
		t.Fatalf("no tint declared: %v", k.Teinte)
	}
}
