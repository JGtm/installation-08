package himap

// LOCAL-CHANGE (infinite-theater-3d): blend-mode classification after reading the real
// `alpha blend mode` byte.

import "testing"

func TestMelangeOpaqueEtEcrit(t *testing.T) {
	cas := []struct {
		mode    ModeMelange
		couches bool
		degrade bool // layers carry no color layer, a degrade alone (LOCAL-CHANGE (onyx): real content, coucheReelle)
		opaque  bool
		ecrit   int
	}{
		{MelangeOpaque, false, false, true, 0},
		{melangeInconnuBrut, false, false, true, -1},
		{MelangeAdditif, true, false, false, 1},
		{MelangeAlpha, false, false, false, 3},
		{MelangeAlpha, true, false, true, 0},
		{MelangeAlphaPremultiplie, true, false, true, 0},
		{MelangeAlpha, true, true, true, 0}, // Streets' wet asphalt shape: drawn with its gradient layers (a film is by ID, TestCoucheAlphaVitre)
		{melangeDecalAlpha, false, false, true, 0},
		{melangeDecalOpaque, false, false, true, 0},
		{melangeDecalAoOpaque, false, false, true, 0},
		{melangeDecalAoAlpha, false, false, true, 0},
		{29, false, false, false, 29}, // AccumulateAdditive
	}
	for _, c := range cas {
		m := Materiau{Melange: c.mode}
		if c.couches {
			if c.degrade {
				m.Couches = &Couches{Couches: []Couche{{Sorte: CoucheDegrade}}}
			} else {
				m.Couches = &Couches{Couches: []Couche{{Sorte: CoucheCouleur}}}
			}
		}
		if m.Opaque() != c.opaque || m.melangeEcrit() != c.ecrit {
			t.Errorf("mode %d : opaque %v ecrit %d, want %v %d", c.mode, m.Opaque(), m.melangeEcrit(), c.opaque, c.ecrit)
		}
	}
}

// TestCoucheAlphaVitre: a layered alpha-blended material that is glass stays see-through, by
// its shader (shadersVitres) or by an in-game observation (Recharge's attic windows, 669f626c);
// one that carries a color layer and is not draws with its layers. LOCAL-CHANGE
// (infinite-theater-3d, onyx), 2026-11-29: one whose only layer is a degrade is a see-through film
// (FilmDegrade) when its decoded alpha (film_alpha.go, CouvertureFilm) covers less than all:
// Recharge's Whirlpool films (1c0890f9 0.46, c780a68e 0.12, dam-pool-film.md) are not Opaque
// (2026-11-24) and still export their layers (CouchesExportees; water-dxil.md §4.1(a)). The layer
// kind does not make a film: Streets' wet asphalt 2bc7850d has a degrade layer alone (its build
// format 54 GLB went out layerless BLEND under 9bda7983) and stays solid at full cover, and so does
// a degrade-only material without a decoded coverage. Glass whose only layer is a degrade stays
// glass, and a water material (eau.go) is neither glass nor opaque.
func TestCoucheAlphaVitre(t *testing.T) {
	degrade := func() *Couches { return &Couches{Couches: []Couche{{Sorte: CoucheDegrade}}} }
	couleur := func() *Couches { return &Couches{Couches: []Couche{{Sorte: CoucheCouleur}}} }
	cov := func(v float32) *float32 { return &v }
	for _, c := range []struct {
		m      Materiau
		opaque bool
		film   bool // FilmDegrade, its layers exported but drawn see-through
	}{
		{Materiau{ID: 0x669f626c, Shader: 0x377bfad9, Melange: MelangeAlpha, Couches: degrade(), CouvertureFilm: cov(0.3)}, false, false},
		{Materiau{ID: 3, Shader: 0x71ea41c5, Melange: MelangeAlpha, Couches: degrade()}, false, false},
		{Materiau{ID: 4, Melange: MelangeAlpha, Verre: true, Couches: degrade()}, false, false},
		{Materiau{ID: 5, Shader: 0x0278b76b, Melange: MelangeAlpha, PasseTransparente: true}, false, false},
		{Materiau{ID: 0x2bc7850d, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: couleur()}, true, false},
		{Materiau{ID: 0x2bc7850d, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: degrade(), CouvertureFilm: cov(1)}, true, false}, // its real shape, full cover
		{Materiau{ID: 0x2bc7850d, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: degrade()}, true, false},                         // no decoded alpha
		{Materiau{ID: 0x06815a0e, Shader: 0x1e9e7a91, Melange: MelangeAlpha, Couches: degrade()}, true, false},
		{Materiau{ID: 0x669f626c, Shader: 0x377bfad9, Melange: MelangeAlpha, Couches: couleur()}, false, false},
		// LOCAL-CHANGE (onyx, 2026-12-10): Aquarius's Blue Courtyard floor glass, one color layer,
		// glass by its shader (shadersVitres), not by an observation of its own.
		{Materiau{ID: 0x8c5613ad, Shader: 0x377bfad9, Melange: MelangeAlpha, Couches: couleur()}, false, false},
		{Materiau{ID: 0xfe83e339, Shader: 0x377bfad9, Melange: MelangeAlphaPremultiplie, Couches: couleur()}, false, false},
		{Materiau{ID: 1, Shader: 0x71ea41c5, Melange: MelangeAlpha, Couches: couleur()}, false, false},
		{Materiau{ID: 2, Melange: MelangeAlphaPremultiplie, Verre: true, Couches: couleur()}, false, false},
		{Materiau{ID: 0xc780a68e, Shader: 0x1e9e7a91, Melange: MelangeAlpha, Couches: degrade(), CouvertureFilm: cov(0.12)}, false, true},
		{Materiau{ID: 0x1c0890f9, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: degrade(), CouvertureFilm: cov(0.46)}, false, true},
		{Materiau{ID: 0xb24f0c0d, Shader: 0x1e9e7a91, Melange: MelangeAlphaPremultiplie, Couches: degrade(), CouvertureFilm: cov(0.1)}, false, true},
		{Materiau{ID: 6, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: &Couches{Couches: []Couche{{Sorte: CoucheDegrade}, {Sorte: CoucheCouleur}}}, CouvertureFilm: cov(0.2)}, true, false},
		{Materiau{ID: 7, Shader: 0x2abae03b, Melange: MelangeOpaque, Couches: degrade(), CouvertureFilm: cov(0.2)}, true, false},
		{Materiau{ID: 0x8bc0a3d0, Shader: 0xff2a209d, Melange: MelangeOpaque, Verre: true, Couches: couleur()}, true, false},
	} {
		if c.m.Opaque() != c.opaque {
			t.Errorf("mat %08x: opaque %v, want %v", c.m.ID, c.m.Opaque(), c.opaque)
		}
		if c.m.FilmDegrade() != c.film {
			t.Errorf("mat %08x: film %v, want %v", c.m.ID, c.m.FilmDegrade(), c.film)
		}
		if ex := c.m.Couches != nil && (c.opaque || c.film); c.m.CouchesExportees() != ex {
			t.Errorf("mat %08x: layers exported %v, want %v", c.m.ID, c.m.CouchesExportees(), ex)
		}
		// A film is drawn blended: its blend mode goes out, never the opaque 0, at its coverage.
		if c.film {
			if v, ok := c.m.Couverture(nil); c.m.melangeEcrit() != int(c.m.Melange) || !ok || v != float64(*c.m.CouvertureFilm) {
				t.Errorf("mat %08x: blend written %d, coverage %v %v", c.m.ID, c.m.melangeEcrit(), v, ok)
			}
		}
		// Glass never enters the water path, and the films are not water.
		if c.m.Eau != nil || shadersEau[c.m.Shader] && c.m.ID != 5 {
			t.Errorf("mat %08x: in the water bucket", c.m.ID)
		}
	}
	// The glass cases above stay glass with a degrade layer.
	for _, id := range []uint32{0x669f626c} {
		if m := (Materiau{ID: id, Shader: 0x377bfad9, Melange: MelangeAlpha, Couches: degrade()}); !m.Vitre() {
			t.Errorf("mat %08x: no longer glass", id)
		}
	}
	if m := (Materiau{ID: 3, Shader: 0x71ea41c5, Melange: MelangeAlpha, Couches: degrade()}); !m.Vitre() {
		t.Error("a shadersVitres material with a degrade layer is no longer glass")
	}
}

// TestFilmDegradeGLB (LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29): in the GLB a
// Whirlpool film (1c0890f9, a degrade layer alone, decoded coverage 0.46) goes out BLEND with its
// blend mode, its layers and `couverture`; Streets' wet asphalt (2bc7850d, same shader and shape,
// full cover) goes out opaque with its layers, as before. A see-through layered material of
// another rank (additive, not an emitter: couchesTransparentes) goes out with its layers too; a
// multiply rank does not.
func TestFilmDegradeGLB(t *testing.T) {
	cov := func(v float32) *float32 { return &v }
	tri := []float32{0, 0, 0, 1, 0, 0, 0, 1, 0}
	deg := func(b uint32) *Couches { return &Couches{Couches: []Couche{{Sorte: CoucheDegrade, Bitmap: b}}} }
	m := &MaillageMonde{
		Materiaux: map[uint32]Materiau{
			0x1c0890f9: {ID: 0x1c0890f9, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: deg(0x25f84530), CouvertureFilm: cov(0.46)},
			0x2bc7850d: {ID: 0x2bc7850d, Shader: 0x2abae03b, Melange: MelangeAlpha, Couches: deg(0x71a919e8), CouvertureFilm: cov(1)},
			0x784d112c: {ID: 0x784d112c, Melange: MelangeAdditif, Couches: deg(0x25f84530)},
			0x59c4d239: {ID: 0x59c4d239, Melange: MelangeDoubleMultiplie, Couches: deg(0x25f84530)},
		},
		TexturesCouches: map[uint32]Texture{0x25f84530: {Image: alphaUni(200)}, 0x71a919e8: {Image: alphaUni(145)}},
	}
	var sommets []float32
	indices := map[uint32][]uint32{}
	k := uint32(0)
	for id := range m.Materiaux {
		sommets = append(sommets, tri...)
		indices[id] = []uint32{k, k + 1, k + 2}
		k += 3
	}
	m.Structure = GroupeMaillage{Sommets: sommets, Indices: indices}
	doc, _, err := documentGLB(m, "test", nil)
	if err != nil {
		t.Fatal(err)
	}
	vus := 0
	for _, g := range doc.Materials {
		_, couches := g.Extras["couches"]
		c, couverture := g.Extras["couverture"]
		switch g.Name {
		case "mat_1c0890f9":
			vus++
			if v, _ := c.(float32); g.AlphaMode != "BLEND" || g.Extras["melange"] != int(MelangeAlpha) || !couches || !couverture || v != 0.46 || g.Extras["vitre"] != nil {
				t.Errorf("film: alpha %s melange %v couches %v couverture %v vitre %v", g.AlphaMode, g.Extras["melange"], couches, c, g.Extras["vitre"])
			}
		case "mat_2bc7850d":
			vus++
			if g.AlphaMode != "OPAQUE" || g.Extras["melange"] != 0 || !couches || couverture {
				t.Errorf("asphalt: alpha %s melange %v couches %v couverture %v", g.AlphaMode, g.Extras["melange"], couches, c)
			}
		case "mat_784d112c":
			vus++
			if g.AlphaMode != "BLEND" || g.Extras["melange"] != int(MelangeAdditif) || !couches {
				t.Errorf("additive layers: alpha %s melange %v couches %v", g.AlphaMode, g.Extras["melange"], couches)
			}
		case "mat_59c4d239":
			vus++
			if couches {
				t.Error("a multiply rank carries its layers")
			}
		}
	}
	if vus != 4 {
		t.Fatalf("%d of 4 materials written", vus)
	}
}
