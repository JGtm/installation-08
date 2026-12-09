// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-11-29.
//
// Package himap — film_alpha.go : the alpha of the layered film shaders (Recharge's Whirlpool
// films, shaders 1e9e7a91 and 2abae03b), and the coverage it gives a material.
//
// Source, CONFIRMED from DXIL:
//
//   - 1e9e7a91, forward entry shbc 839da519 (infinite-library docs/research/sweep-blend.md,
//     "Mismatch C"; %TEMP%\infinite-library-dxc\sweep\839da519_pixel.txt, re-read here: %158/%159
//     sample alpha_map_texture (index at $Globals 400, transform at 416) and keep its red; %637/%638
//     alpha_Scale x red; %640/%641 + alpha_Bias; %642 saturate; %643 red squared; %644-%646 the
//     lerp by the depth fade %636);
//
//   - 2abae03b, pixel program 688ee58c (infinite-library docs/research/dam-pool-film.md, "The
//     films' real alpha", lines %308-317 there), the same formula on its own $Globals layout.
//
//     alpha = r^2 + fade x (saturate(alpha_Scale x r + alpha_Bias) - r^2), r = alpha map red
//     fade  = alpha_Density > 0 ? saturate(alpha_Density x max(0, 1/sceneDepth - 1/depth) + 0.1) : 1
//
// The parameters are read by name from the shader's declared parameters, so each shader's own
// layout applies. The depth fade needs the scene depth behind the film at each pixel, which an
// export cannot know: it is left out (fade 1, exact when alpha_Density is 0, the value away from
// any geometry the film nears otherwise; INFERRED for alpha_Density > 0, where the game fades the
// film down to 0.1 of that near an intersection). The coverage is the mean of that alpha over the
// alpha map, as Couverture's is over a color map's alpha (4e790d50): the viewer blends the film's
// layers at one opacity, not per pixel.
package himap

// shadersAlphaFilm: the shaders whose see-through alpha is the formula above (DXIL-traced).
var shadersAlphaFilm = map[uint32]bool{
	0x1e9e7a91: true, // Recharge's Whirlpool films (c780a68e, ...), forward entry 839da519
	0x2abae03b: true, // Recharge's Whirlpool film 1c0890f9, Streets' wet asphalt 2bc7850d; program 688ee58c
}

// The film alpha's scalar parameters (murmur3 of the name, as mapvar.LabelHash). The DXIL spells
// them alpha_Scale, alpha_Bias, alpha_Density; the lowercase spelling is accepted as well, since
// which one the tag's parameter table hashes was not read (the texture's name is lowercase).
const (
	nomAlphaEchelle    = 0xdb2f1e4c // alpha_Scale
	nomAlphaBiais      = 0xa3b160c2 // alpha_Bias
	nomAlphaDensite    = 0x2b3656d6 // alpha_Density
	nomAlphaEchelleMin = 0x444b0795 // alpha_scale
	nomAlphaBiaisMin   = 0xbfccf32d // alpha_bias
	nomAlphaDensiteMin = 0xf590fb2b // alpha_density
)

// AlphaFilm is a film shader's alpha recipe as a material sets it: its alpha map and three scalars.
type AlphaFilm struct {
	Carte                   uint32
	Echelle, Biais, Densite float32
}

// alphaFilmParNoms reads a material's AlphaFilm from its postprocess `pp`: nil for a shader outside
// shadersAlphaFilm, or one whose parameters or alpha map the material does not carry.
func alphaFilmParNoms(shader uint32, params ParametresShader, pp postprocessLu) *AlphaFilm {
	if !shadersAlphaFilm[shader] {
		return nil
	}
	return lisAlphaFilm(params, pp)
}

// lisAlphaFilm reads the alpha map and the three scalars by name, whatever the shader
// (verre_couches.go reads the layered glass d6e5b80a's through it).
func lisAlphaFilm(params ParametresShader, pp postprocessLu) *AlphaFilm {
	o, ok := params[nomCarteAlpha]
	if !ok {
		return nil
	}
	// The alpha map's shdv "register" is an ordinal into the raw texture records on both film
	// shaders (5 on 1e9e7a91, 2 on 2abae03b; TestFilmsRechargeGamefiles), as the coh texture's is
	// (couches_hauteur.go): the slot first, then the ordinal. Reading the slot alone left every
	// Whirlpool film without its recipe, so all six went out opaque (a black disc over the pool).
	carte, ok := pp.textures[o]
	if !ok || carte == 0 {
		if carte, ok = ordinalBitmap(pp, o); !ok {
			return nil
		}
	}
	c := lecteurConstantes(pp.constantes)
	lit := func(noms ...uint32) (float32, bool) {
		for _, n := range noms {
			if o, ok := params[n]; ok && o >= 0 && o+4 <= len(pp.constantes) {
				return c.f(o), true
			}
		}
		return 0, false
	}
	echelle, ok1 := lit(nomAlphaEchelle, nomAlphaEchelleMin)
	biais, ok2 := lit(nomAlphaBiais, nomAlphaBiaisMin)
	densite, ok3 := lit(nomAlphaDensite, nomAlphaDensiteMin)
	if !ok1 || !ok2 || !ok3 {
		return nil
	}
	return &AlphaFilm{Carte: carte, Echelle: echelle, Biais: biais, Densite: densite}
}

// alpha is the film's alpha at an alpha map red `r` in 0..1, the depth fade left out (fade 1).
func (a AlphaFilm) alpha(r float64) float64 {
	return min(max(float64(a.Echelle)*r+float64(a.Biais), 0), 1)
}

// couverture is the mean of the film's alpha over its alpha map `t` (its red channel); ok false
// for an image that did not load.
func (a AlphaFilm) couverture(t Texture) (float64, bool) {
	if t.Image == nil || len(t.Image.Pix) < 4 {
		return 0, false
	}
	var s float64
	n := len(t.Image.Pix) / 4
	for i := 0; i < n; i++ {
		s += a.alpha(float64(t.Image.Pix[4*i]) / 255)
	}
	return s / float64(n), true
}

// calculeCouverturesFilms sets each film material's CouvertureFilm from its alpha map, once the
// map's textures are read (resoutTextures).
func (m *MaillageMonde) calculeCouverturesFilms() {
	for id, mat := range m.Materiaux {
		// LOCAL-CHANGE (onyx, 2026-12-05): the layered glass d6e5b80a (verre_couches.go).
		if v := mat.VerreCouches; v != nil {
			if t, ok := m.TexturesCouches[v.Carte]; ok {
				if c, ok := couvertureVerreCouches(*v, t); ok {
					f := float32(c)
					mat.CouvertureVerre = &f
					m.Materiaux[id] = mat
				}
			}
		}
		a := mat.AlphaFilm
		if a == nil {
			continue
		}
		t, ok := m.TexturesCouches[a.Carte]
		if !ok {
			continue
		}
		if c, ok := a.couverture(t); ok {
			v := float32(c)
			mat.CouvertureFilm = &v
			m.Materiaux[id] = mat
		}
	}
}
