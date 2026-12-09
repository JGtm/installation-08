package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): decoupeGenerique (decoupe.go), the generic
// alpha-cutout rule that replaces per-shader hand entries for any opaque material whose shader
// declares one of the four generic threshold fields and one of famillesDecoupeGenerique's own
// texture names.

import (
	"encoding/binary"
	"image"
	"math"
	"testing"
)

// constantesSeuil: a constants array with a single float32 at `offset`.
func constantesSeuil(size, offset int, v float32) []byte {
	c := make([]byte, size)
	binary.LittleEndian.PutUint32(c[offset:], math.Float32bits(v))
	return c
}

func TestDecoupeGeneriqueSurfaceColorMap(t *testing.T) {
	// 2f41fa3a's own family: surface_color_map_texture at register 5, ac_threshold at byte 176.
	nomTexture := hashTexture("surface_color_map")
	params := ParametresShader{nomTexture: 5, nomSeuilDecoupe: 176}
	textures := map[int]uint32{5: 0xA1}
	d := decoupeGenerique(params, textures, constantesSeuil(180, 176, 0.3))
	if d == nil {
		t.Fatal("no cut for a shader declaring surface_color_map_texture and ac_threshold")
	}
	want := Decoupe{Bitmap: 0xA1, Echelle: [2]float32{1, 1}, Puissance: 1, Seuil: 0.3, AlphaSeul: true, Noms: true, Canal: canalAlpha}
	if *d != want {
		t.Fatalf("cut %+v, want %+v", *d, want)
	}
}

func TestDecoupeGeneriqueGrayscaleMap(t *testing.T) {
	// c406a4d4/dd26a1d3's family: grayscale_map_texture, blue channel, ac_threshold.
	nomTexture := hashTexture("grayscale_map")
	params := ParametresShader{nomTexture: 10, nomSeuilDecoupe: 156}
	textures := map[int]uint32{10: 0xB2}
	d := decoupeGenerique(params, textures, constantesSeuil(160, 156, 0.5))
	if d == nil {
		t.Fatal("no cut for a shader declaring grayscale_map_texture and ac_threshold")
	}
	if d.Bitmap != 0xB2 || d.Canal != canalBleu || d.Seuil != 0.5 {
		t.Fatalf("cut %+v, want bitmap B2 canal bleu seuil 0.5", *d)
	}
}

func TestDecoupeGeneriqueAlphaMapAddPow(t *testing.T) {
	// 4a8713ab's family: alpha_map_texture, red channel, the add+pow shape.
	nomTexture := hashTexture("alpha_map")
	params := ParametresShader{nomTexture: 20, nomSeuilDecoupe: 100, nomAlphaPuissance: 104, nomAlphaAjout: 108}
	textures := map[int]uint32{20: 0xC3}
	c := make([]byte, 112)
	binary.LittleEndian.PutUint32(c[100:], math.Float32bits(0.4))
	binary.LittleEndian.PutUint32(c[104:], math.Float32bits(2))
	binary.LittleEndian.PutUint32(c[108:], math.Float32bits(0.1))
	d := decoupeGenerique(params, textures, c)
	if d == nil {
		t.Fatal("no cut for alpha_map_texture + alpha_power + alpha_add + ac_threshold")
	}
	want := Decoupe{Bitmap: 0xC3, Echelle: [2]float32{1, 1}, Puissance: 2, Ajout: 0.1, Seuil: 0.4, AlphaSeul: true, Noms: true, Canal: canalRouge}
	if *d != want {
		t.Fatalf("cut %+v, want %+v", *d, want)
	}
}

func TestDecoupeGeneriqueNil(t *testing.T) {
	nomTexture := hashTexture("surface_color_map")
	// No threshold field at all.
	if decoupeGenerique(ParametresShader{nomTexture: 5}, map[int]uint32{5: 0xA1}, constantesSeuil(180, 176, 0.3)) != nil {
		t.Error("cut without any of the four threshold fields")
	}
	// Threshold field declared, but no known texture name.
	if decoupeGenerique(ParametresShader{nomSeuilDecoupe: 176}, map[int]uint32{5: 0xA1}, constantesSeuil(180, 176, 0.3)) != nil {
		t.Error("cut without a known texture name")
	}
	// Known texture name, but its register has no bound bitmap.
	if decoupeGenerique(ParametresShader{nomTexture: 5, nomSeuilDecoupe: 176}, map[int]uint32{}, constantesSeuil(180, 176, 0.3)) != nil {
		t.Error("cut without a bound bitmap")
	}
	// A threshold of 0 cuts nothing (decoupeDuShader's own rule).
	if decoupeGenerique(ParametresShader{nomTexture: 5, nomSeuilDecoupe: 176}, map[int]uint32{5: 0xA1}, constantesSeuil(180, 176, 0)) != nil {
		t.Error("cut with a threshold of 0")
	}
	// A threshold field declared past the constants.
	if decoupeGenerique(ParametresShader{nomTexture: 5, nomSeuilDecoupe: 176}, map[int]uint32{5: 0xA1}, constantesSeuil(180, 176, 0.3)[:170]) != nil {
		t.Error("cut read past the constants")
	}
}

// TestDecoupeGeneriqueCanauxConnus confirms hashTexture's "<nom>_texture" convention against
// onyx's own already-known hashes for the same declared names (CONFIRMED by a scratch
// mapvar.LabelHash check against nomCarteAlpha and nomHauteurMacro, this session).
func TestDecoupeGeneriqueCanauxConnus(t *testing.T) {
	if got := hashTexture("alpha_map"); got != nomCarteAlpha {
		t.Errorf("hashTexture(alpha_map) = %#x, want nomCarteAlpha %#x", got, nomCarteAlpha)
	}
	if got := hashTexture("macro_coh_texture"); got != nomHauteurMacro {
		t.Errorf("hashTexture(macro_coh_texture) = %#x, want nomHauteurMacro %#x", got, nomHauteurMacro)
	}
	if got, want := hashTexture("surface_color_map"), uint32(0x9d92f94d); got != want {
		t.Errorf("hashTexture(surface_color_map) = %#x, want %#x (nomsSurfaces[1].couleur)", got, want)
	}
}

// TestAlphaTrancheCanal: the crossing check on an explicit non-alpha channel (grayscale_map's
// blue), the same answer alphaTranche gives on the alpha byte.
func TestAlphaTrancheCanal(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	copy(img.Pix, []uint8{0, 0, 0, 255, 0, 0, 255, 255})
	if !alphaTrancheCanal(img, 0.5, 2) {
		t.Error("blue 0 and 255 at 0.5: crossing missed on channel 2 (blue)")
	}
	if alphaTrancheCanal(img, 0.5, 3) {
		t.Error("alpha is 255 on both texels: no crossing on channel 3 (alpha)")
	}
}
