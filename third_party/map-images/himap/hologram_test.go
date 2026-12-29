package himap

import (
	"image"
	"testing"
)

// hologramParams builds the shader parameter table a Hologram shader declares: the three reals
// at the Hologram's own bytes, plus the shape and palette texture names at the given slots.
func hologramParams(shapeSlot, paletteSlot int) ParametresShader {
	return ParametresShader{
		nomBaseIntensite: 336, nomEdgeIntensite: 292, nomEmissiveStrength: 400,
		nomHologramAlpha: shapeSlot, nomHologramPalette: paletteSlot,
	}
}

func TestHologramLayout(t *testing.T) {
	if !hologramLayout(hologramParams(248, 416)) {
		t.Fatal("hologramLayout rejected a shader at the Hologram's own bytes")
	}
	if hologramLayout(ParametresShader{nomBaseIntensite: 336, nomEdgeIntensite: 292, nomEmissiveStrength: 999}) {
		t.Fatal("hologramLayout accepted a shader with a displaced emissive_strength")
	}
	if hologramLayout(nil) {
		t.Fatal("hologramLayout accepted no declared parameters at all")
	}
}

func TestHologramDuShaderBlade(t *testing.T) {
	params := hologramParams(248, 416)
	pp := postprocessLu{
		textures:   map[int]uint32{248: 0xd0c95d03, 416: 0x8b152965, 112: 0x11111111},
		constantes: constantesAvec(500, map[int]float32{336: 1.25, 292: 0.1, 400: 30, 128: 2, 132: 3, 136: 0, 140: 0}),
	}
	h := hologramDuShader(params, pp, false)
	if h == nil {
		t.Fatal("hologramDuShader: a blade (shape bound) returned nil")
	}
	if h.Textures["texAlpha"] != 0xd0c95d03 || h.Textures["palette"] != 0x8b152965 || h.Textures["uvDistort"] != 0x11111111 {
		t.Fatalf("hologramDuShader: textures = %+v", h.Textures)
	}
	if h.Values["base"] != 1.25 || h.Values["edge"] != 0.1 || h.Values["emissive"] != 30 {
		t.Fatalf("hologramDuShader: values = %+v", h.Values)
	}
	if xf := h.Transforms["uvDistort"]; xf.Echelle != [2]float32{2, 3} {
		t.Fatalf("hologramDuShader: uvDistort transform = %+v", xf)
	}
	if h.Additive {
		t.Fatal("hologramDuShader: additive should follow the material's own blend mode, not default true")
	}
}

func TestHologramDuShaderHilt(t *testing.T) {
	// A hilt's layout: the same three reals, but no bound shape (runtimeHologramAlphaTexture
	// left at the shader's default, never bound by the material).
	params := hologramParams(248, 416)
	pp := postprocessLu{textures: map[int]uint32{416: 0x8b152965}, constantes: constantesAvec(500, nil)}
	if h := hologramDuShader(params, pp, false); h != nil {
		t.Fatalf("hologramDuShader: a hilt (no shape bound) should stay nil, got %+v", h)
	}
}

func TestHologramDuShaderNotHologram(t *testing.T) {
	// A shader of the same energy family at displaced bytes (e.g. a future, different layout) is
	// not read as this specific Hologram.
	params := ParametresShader{nomBaseIntensite: 100, nomEdgeIntensite: 50, nomEmissiveStrength: 900,
		nomHologramAlpha: 248, nomHologramPalette: 416}
	pp := postprocessLu{textures: map[int]uint32{248: 0xd0c95d03, 416: 0x8b152965}, constantes: constantesAvec(500, nil)}
	if h := hologramDuShader(params, pp, false); h != nil {
		t.Fatalf("hologramDuShader: a non-Hologram layout should stay nil, got %+v", h)
	}
}

func TestHologramFonctions(t *testing.T) {
	params := hologramParams(248, 416)
	pp := postprocessLu{
		textures:   map[int]uint32{248: 0xd0c95d03, 416: 0x8b152965},
		constantes: constantesAvec(500, map[int]float32{336: 1.25, 292: 0.1, 400: 30, 352: 0, 404: 0}),
		animes: []ParametreAnime{
			// Sword_Fade_Control (byte 352), an object input with an identity curve: baked at its
			// drawn (Max) value, overriding the raw constant.
			{Sorte: AnimeValeur, Octet: 352, Entree: 0xaaaaaaaa, Fonction: FonctionJeu{Type: 0, Min: 0, Max: -1}},
			// Tex_02's V offset (component 3, offset y, of its transform at byte 384), a periodic
			// function of time: a scroll, not baked.
			{Sorte: AnimeDecalageY, Octet: 384 + 12, Fonction: FonctionJeu{Type: fonctionPeriodique, Min: 0, Max: 1,
				Periodiques: []Periodique{{Frequence: 0.25}}}},
		},
	}
	h := hologramDuShader(params, pp, false)
	if h == nil {
		t.Fatal("hologramDuShader: unexpected nil")
	}
	if h.Values["fade"] != -1 {
		t.Fatalf("hologramFonctions: fade not baked at its drawn value: %+v", h.Values)
	}
	if len(h.Scrolls) != 1 || h.Scrolls[0].Target != "tex02" || h.Scrolls[0].Component != 3 || h.Scrolls[0].Frequency != 0.25 {
		t.Fatalf("hologramFonctions: scrolls = %+v", h.Scrolls)
	}
}

// TestHologramExtras verifies that a blade's Hologramme is written to extras.hologram as this
// document's own glTF texture indices, its transform, its values, its colors and its blend,
// ported from infinite-library e3eca56d glb_textures.go hologramExtras.
func TestHologramExtras(t *testing.T) {
	shape := uint32(0xd0c95d03)
	palette := uint32(0x8b152965)
	e := &ecrivainMateriaux{doc: &gltfDoc{}, bin: &tamponGLB{}, m: &MaillageMonde{
		TexturesCouches: map[uint32]Texture{
			shape:   *uni(2, 2, 10, 20, 30),
			palette: {Image: func() *image.NRGBA { return uni(2, 2, 40, 50, 60).Image }(), SRGB: true},
		},
	}}
	h := &Hologramme{
		Textures:   map[string]uint32{"texAlpha": shape, "palette": palette},
		Transforms: map[string]Transfo{"texAlpha": {Echelle: [2]float32{1, 1}}, "palette": {Echelle: [2]float32{2, 2}, Decalage: [2]float32{0.5, 0}}},
		Values:     map[string]float32{"base": 1.25, "edge": 0.1, "emissive": 30},
		RevealColor: [3]float32{1, 1, 1}, PaletteHue: [3]float32{1, 1, 1},
		Additive: true,
	}
	hx, err := e.hologramExtras(h)
	if err != nil {
		t.Fatal(err)
	}
	if hx == nil {
		t.Fatal("hologramExtras: nil for a blade with both its shape and its palette bound")
	}
	// In the order of their names, so the same blade always gives the same file.
	tex, ok := hx["textures"].(map[string]int)
	if !ok || tex["palette"] != 0 || tex["texAlpha"] != 1 {
		t.Fatalf("hologramExtras: textures = %+v", hx["textures"])
	}
	srgb, ok := hx["srgb"].(map[string]bool)
	if !ok || srgb["texAlpha"] || !srgb["palette"] {
		t.Fatalf("hologramExtras: srgb = %+v", hx["srgb"])
	}
	if hx["additive"] != true {
		t.Fatalf("hologramExtras: additive = %+v", hx["additive"])
	}
	xf, ok := hx["transforms"].(map[string][4]float32)
	if !ok || xf["palette"] != [4]float32{2, 2, 0.5, 0} {
		t.Fatalf("hologramExtras: transforms = %+v", hx["transforms"])
	}
	// Two glTF textures were actually written (not just indexed).
	if len(e.doc.Textures) != 2 {
		t.Fatalf("hologramExtras: wrote %d glTF textures, want 2", len(e.doc.Textures))
	}
}

// TestHologramExtrasIncomplete verifies that a blade missing either its shape or its palette
// texture (unreadable, or never collected into TexturesCouches) writes no extras at all, rather
// than a partial, unusable hologram block.
func TestHologramExtrasIncomplete(t *testing.T) {
	e := &ecrivainMateriaux{doc: &gltfDoc{}, bin: &tamponGLB{}, m: &MaillageMonde{TexturesCouches: map[uint32]Texture{}}}
	h := &Hologramme{Textures: map[string]uint32{"texAlpha": 0xd0c95d03, "palette": 0x8b152965}, Transforms: map[string]Transfo{}, Values: map[string]float32{}}
	hx, err := e.hologramExtras(h)
	if err != nil {
		t.Fatal(err)
	}
	if hx != nil {
		t.Fatalf("hologramExtras: expected nil without readable textures, got %+v", hx)
	}
}

func TestHologramTarget(t *testing.T) {
	if n, c := hologramTarget(336); n != "base" || c != -1 {
		t.Fatalf("hologramTarget(336) = %q, %d", n, c)
	}
	if n, c := hologramTarget(432); n != "palette" || c != 0 {
		t.Fatalf("hologramTarget(432) (palette transform scale x) = %q, %d", n, c)
	}
	if n, _ := hologramTarget(999999); n != "" {
		t.Fatalf("hologramTarget of an unrelated byte should be empty, got %q", n)
	}
}
