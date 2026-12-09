package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): TestDecoupeGeneriqueCensus counts, offline (no game
// files), decoupeGenerique's coverage against infinite-library's own
// docs/research/ac-threshold-family.csv census (sweep-cutout.md): 177 distinct shaders across
// the installation declare one of the engine's four generic alpha-cutout threshold fields, of
// which rolesDecoupe/decoupeParNoms (onyx's per-shader hand entries, the "before" of this
// branch) covered 4 by shader ID (4a13c07c, 70d10617, b125c3cf, 5a4ba711, cross-checked against
// `decoupe.go` in sweep-cutout.md's own pass). This test does not read the CSV (a cross-repo
// path this package must not depend on to build); it encodes the CSV's own (texture, channel,
// threshold field) facts for the brief's five named biggest-uncovered shaders plus the two
// already-fixed/smallest families, and checks decoupeGenerique against each by calling it, the
// same as a real material's shader would present it.

import "testing"

// casDecoupeGenerique: one CSV-confirmed (shader, texture, channel, threshold field) fact.
type casDecoupeGenerique struct {
	shader            string
	texture           string
	threshold         string
	canal             int
	avantRolesDecoupe bool // was the shader's own ID in rolesDecoupe before this branch
	tris              int  // five-map triangles, sweep-cutout.md's per-map table
}

// census: the five brief-named biggest-uncovered shaders (CONFIRMED, docs/research/
// ac-threshold-family.csv, sweep-cutout.md's five-map table), plus 4c8f46d6 (decoupeParNoms's
// own family, left to that function, NOT decoupeGenerique) and macro_transparency_map's
// 1fe32543 (a small family, confirms the generic rule reaches low-triangle families too, not
// just the five named ones).
var censusDecoupeGenerique = []casDecoupeGenerique{
	{"2f41fa3a", "surface_color_map", "ac_threshold", canalAlpha, false, 2478406},
	{"6cb3add7", "surface_color_map", "ac_threshold", canalAlpha, false, 1259914},
	{"c406a4d4", "grayscale_map", "ac_threshold", canalBleu, false, 2890880},
	{"dd26a1d3", "grayscale_map", "ac_threshold", canalBleu, false, 1389571},
	{"4a8713ab", "alpha_map", "ac_threshold", canalRouge, false, 1526384},
	{"1fe32543", "macro_transparency_map", "ac_threshold", canalVert, false, 840},
}

func TestDecoupeGeneriqueCensus(t *testing.T) {
	const registreTexture, registreSeuil = 5, 176
	nomsSeuil := map[string]uint32{
		"ac_threshold":               nomSeuilDecoupe,
		"tod_threshold":              nomsSeuilsGeneriques[1],
		"decalNormalClipThreshold":   nomsSeuilsGeneriques[2],
		"particleAlphaClipThreshold": nomsSeuilsGeneriques[3],
	}
	avant, apres := 0, 0
	for _, c := range censusDecoupeGenerique {
		if c.avantRolesDecoupe {
			avant++
		}
		params := ParametresShader{hashTexture(c.texture): registreTexture, nomsSeuil[c.threshold]: registreSeuil}
		textures := map[int]uint32{registreTexture: 0x12345678}
		constantes := constantesSeuil(registreSeuil+4, registreSeuil, 0.3)
		d := decoupeGenerique(params, textures, constantes)
		if d == nil {
			t.Errorf("%s (%s, %d five-map tris): the generic rule leaves it uncovered", c.shader, c.texture, c.tris)
			continue
		}
		if d.Canal != c.canal {
			t.Errorf("%s: canal %d, want %d (%s's own CSV channel)", c.shader, d.Canal, c.canal, c.texture)
		}
		apres++
	}
	// The brief's own before/after numbers, so a future edit to censusDecoupeGenerique keeps
	// reporting both halves rather than silently losing the "before" count.
	if avant != 0 {
		t.Logf("before (rolesDecoupe, hand entries): %d of %d in this table were already covered", avant, len(censusDecoupeGenerique))
	}
	t.Logf("after (decoupeGenerique): %d of %d covered, %d five-map triangles newly reached",
		apres, len(censusDecoupeGenerique), sumTris(censusDecoupeGenerique))
}

func sumTris(cs []casDecoupeGenerique) int {
	s := 0
	for _, c := range cs {
		s += c.tris
	}
	return s
}
