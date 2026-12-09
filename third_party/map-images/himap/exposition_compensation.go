// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/exposition_compensation.go (infinite-library 85a64c2, 2026-11-29).
// Package himap — exposition_compensation.go: a level's exposure compensation curve and pitch
// influence, the two mapping functions of the `cfxs` root after the auto-exposure block, and how
// the game evaluates the compensation. docs/research/exposure-compensation.md has the trace.
//
// LAYOUT (Z-15 `cfxs.xml`, cited not vendored; offsets of the root block, its 0x10-byte header
// included, measured on the installation's 33 `cfxs`):
//
//	+0x40 exposure pitch influence: flags u16 (bit 0 "use default"), mapping function data
//	      reference at +0x44 (its bytes in the tag's data blocks, donneesDuChamp)
//	+0x5C exposure compensation:    flags u16 (bit 0 "use default"), data reference at +0x60
//
// HOW THE GAME USES THE COMPENSATION (CONFIRMED in HaloInfinite.exe, SHA-256
// 5da518ec21f5ab7baeb021aeed2b9892eeb65320dc17d2682f8f55271c203da8, objdump -d -M intel):
//
//	x     = (S - min) / (max - min)                     0x140597123..0x14059713d, no clamp
//	c     = Min + (Max - Min) * v(x)                     0x140596148 (0x1405961a1..0x140596232)
//	E     = ... + S + c + offset + runtime terms        0x14059715a..0x14059716c, 0x140596360..
//	pvExposure = 2^E                                     0x140657876..0x14065788b (exp2f)
//
// S is the adapted exposure (state+0, stops), min/max the resolved exposure block's +0x20/+0x24
// (loaded at 0x140596e75/0x140596e7b), offset its +0x2C; Min/Max the function header's output
// range; v the raw mapping function (0x140473ba0, range input 0). c is in stops: it is added into
// E before exp2f. When the compensation flags word has bit 0 set, the game evaluates the
// default record's function instead (0x1405961a9..0x1405961c8); that record is the globals'
// default `cfxs` (INFERRED: the caller's sixth argument comes from a global singleton,
// 0x144976b50 +0x1d0, at 0x140657714..0x140657733).
package himap

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// Offsets of the two function blocks in the `cfxs` root.
const (
	cfxsOffInfluenceTangage = 0x40
	cfxsOffCompensation     = 0x5C
	// cfxsOffFonctionDonnees: the data reference that follows a function block's flags word.
	cfxsOffFonctionDonnees = 4
)

// Mapping function layout, as the exe's evaluator 0x140473ba0 reads it.
const (
	fonctionCfxsEntete      = 0x20 // the sub-function bytes start here (count at +0x1C)
	fonctionCfxsDrapBornee  = 0x04 // function flags bit 2: v clamped to [0, 1] (0x14047429d)
	fonctionCfxsDrapDecale  = 0x08 // function flags bit 3: v past +0x14 shifted to +0x18 (0x14047427e)
	fonctionCfxsTypeIdent   = 0
	fonctionCfxsTypeConst   = 1
	fonctionCfxsTypeSplines = 8
)

// Kinds of a multi-spline piece (its code's low byte, 0x140474019..0x14047403a).
const (
	MorceauLigne        = 4  // v = c0 x + c1 (0x1404741fe), 16 bytes
	MorceauCubique      = 7  // v = c0 x^3 + c1 x^2 + c2 x + c3 (0x1404741cb), 24 bytes
	MorceauCubiqueLocal = 10 // the cubic in u = sign(t)|t|^e, t = (x - Start)/Width (0x140474172), 36 bytes
	MorceauBezier       = 11 // a Bezier solved by Newton steps (0x140474040); not read here, 24 bytes
)

// ErrFonctionCfxs: a function block whose bytes the reader does not decode exactly.
var ErrFonctionCfxs = errors.New("himap: cfxs mapping function not read")

// MorceauCourbe is one piece of a multi-spline: it holds for inputs up to End (the first piece
// whose End is at or past x is the one evaluated).
type MorceauCourbe struct {
	Sorte int       `json:"kind"`
	Fin   float32   `json:"end"`
	Coefs []float32 `json:"coefs"` // from the highest degree
	// Kind 10 only: t = (x - Debut) / Largeur, u = sign(t) |t|^Exposant.
	Debut    float32 `json:"start,omitempty"`
	Largeur  float32 `json:"width,omitempty"`
	Exposant float32 `json:"exponent,omitempty"`
}

// FonctionCfxs is one of the two function blocks of a `cfxs` root.
type FonctionCfxs struct {
	Drapeaux         uint16          `json:"blockFlags"` // the block's flags word (bit 0 "use default")
	Type             int             `json:"type"`       // 0 identity, 1 constant, 8 multi-spline
	DrapeauxFonction uint8           `json:"functionFlags"`
	Couleurs         int             `json:"-"` // header byte 2: a color function (output not mapped)
	Min              float32         `json:"min"`
	Max              float32         `json:"max"`
	Decale           [2]float32      `json:"-"` // header +0x14, +0x18 (function flags bit 3)
	Morceaux         []MorceauCourbe `json:"pieces,omitempty"`
}

// ParDefaut: the block's flags word sets "use default".
func (f FonctionCfxs) ParDefaut() bool { return f.Drapeaux&BlocParDefaut != 0 }

// Constante: the function is a plain constant (type 1, not ranged, not a color), the case the exe
// skips for the pitch influence (0x1405960f8, tested at 0x1405970fd..0x140597104). Its value is
// Min.
func (f FonctionCfxs) Constante() bool { return f.Type == fonctionCfxsTypeConst && f.Couleurs == 0 }

// Valeur is the function's output at x, as 0x140596148 maps the evaluator's raw value: Min + (Max
// - Min) v, v clamped to [0, 1] when the function flags set bit 2 (0x1405961f8..0x140596229).
func (f FonctionCfxs) Valeur(x float64) float64 {
	v := f.brute(x)
	if f.Couleurs != 0 {
		return v // 0x1405961f2: a color function's raw value goes out as is
	}
	return float64(f.Min) + float64(f.Max-f.Min)*v
}

// brute is the evaluator 0x140473ba0 at input x, range input 0 (what the compensation call
// passes, 0x1405961dd).
func (f FonctionCfxs) brute(x float64) float64 {
	v := 0.0
	switch f.Type {
	case fonctionCfxsTypeIdent:
		v = x // 0x140473c31
	case fonctionCfxsTypeConst:
		// 0x140473c3a: 0, or the range input (0 here) when ranged
	case fonctionCfxsTypeSplines:
		v = courbeEn(f.Morceaux, x)
	}
	if f.DrapeauxFonction&fonctionCfxsDrapDecale != 0 && v > float64(f.Decale[0]) {
		v = v - float64(f.Decale[0]) + float64(f.Decale[1])
	}
	if f.DrapeauxFonction&fonctionCfxsDrapBornee != 0 {
		v = math.Min(math.Max(v, 0), 1)
	}
	return v
}

// courbeEn evaluates a multi-spline curve at x (0x140473fc2..0x14047423a): the first piece whose
// End is at or past x; a piece of a kind the exe does not evaluate is passed over; 0 when no
// piece holds x.
func courbeEn(m []MorceauCourbe, x float64) float64 {
	for _, p := range m {
		if !(float64(p.Fin) >= x) {
			continue
		}
		c := func(k int) float64 { return float64(p.Coefs[k]) }
		switch p.Sorte {
		case MorceauLigne:
			return x*c(0) + c(1)
		case MorceauCubique:
			return ((c(0)*x+c(1))*x+c(2))*x + c(3)
		case MorceauCubiqueLocal:
			t := (x - float64(p.Debut)) / float64(p.Largeur)
			u := math.Pow(math.Abs(t), float64(p.Exposant)) // powf, IAT 0x143607d80
			if t < 0 {
				u = -u
			}
			return ((c(0)*u+c(1))*u+c(2))*u + c(3)
		}
	}
	return 0
}

// litFonctionCfxs decodes a function block: its flags word and the bytes its data reference
// points to. A type other than identity, constant or multi-spline, or a Bezier piece, is refused.
func litFonctionCfxs(drapeaux uint16, b []byte) (FonctionCfxs, error) {
	if len(b) < fonctionCfxsEntete {
		return FonctionCfxs{}, fmt.Errorf("%w: %d bytes", ErrFonctionCfxs, len(b))
	}
	le := binary.LittleEndian
	fl := func(o int) float32 { return fini(math.Float32frombits(le.Uint32(b[o:]))) }
	f := FonctionCfxs{Drapeaux: drapeaux, Type: int(b[0]), DrapeauxFonction: b[1], Couleurs: int(b[2]),
		Min: fl(4), Max: fl(8), Decale: [2]float32{fl(0x14), fl(0x18)}}
	n := int(le.Uint32(b[0x1C:]))
	if n < 0 || fonctionCfxsEntete+n > len(b) {
		return FonctionCfxs{}, fmt.Errorf("%w: %d bytes of sub-function in %d", ErrFonctionCfxs, n, len(b))
	}
	sous := b[fonctionCfxsEntete : fonctionCfxsEntete+n]
	switch f.Type {
	case fonctionCfxsTypeIdent, fonctionCfxsTypeConst:
		return f, nil
	case fonctionCfxsTypeSplines:
	default:
		return FonctionCfxs{}, fmt.Errorf("%w: type %d", ErrFonctionCfxs, f.Type)
	}
	if len(sous) < 4 {
		return FonctionCfxs{}, fmt.Errorf("%w: multi-spline without a piece count", ErrFonctionCfxs)
	}
	// The exe reads the first curve only: a ranged function's second curve is mixed in by the
	// range input, 0 here (0x14047424a..0x140474274).
	count := int(le.Uint32(sous))
	if count <= 0 || count > fnPiecesMaxCfxs {
		return FonctionCfxs{}, fmt.Errorf("%w: %d pieces", ErrFonctionCfxs, count)
	}
	o := 4
	for k := 0; k < count; k++ {
		if o+8 > len(sous) {
			return FonctionCfxs{}, fmt.Errorf("%w: piece %d past %d bytes", ErrFonctionCfxs, k, len(sous))
		}
		p := MorceauCourbe{Sorte: int(sous[o]), Fin: math.Float32frombits(le.Uint32(sous[o+4:]))}
		taille, ncoefs := 24, 0 // 0x14047420e..0x140474233
		switch p.Sorte {
		case MorceauLigne:
			taille, ncoefs = 16, 2
		case MorceauCubique:
			ncoefs = 4
		case MorceauCubiqueLocal:
			taille, ncoefs = 36, 4
		case MorceauBezier:
			return FonctionCfxs{}, fmt.Errorf("%w: Bezier piece", ErrFonctionCfxs)
		}
		if o+taille > len(sous) {
			return FonctionCfxs{}, fmt.Errorf("%w: piece %d past %d bytes", ErrFonctionCfxs, k, len(sous))
		}
		for c := 0; c < ncoefs; c++ {
			p.Coefs = append(p.Coefs, fini(math.Float32frombits(le.Uint32(sous[o+8+4*c:]))))
		}
		if p.Sorte == MorceauCubiqueLocal {
			p.Debut = fini(math.Float32frombits(le.Uint32(sous[o+0x18:])))
			p.Largeur = fini(math.Float32frombits(le.Uint32(sous[o+0x1C:])))
			p.Exposant = fini(math.Float32frombits(le.Uint32(sous[o+0x20:])))
		}
		f.Morceaux = append(f.Morceaux, p)
		o += taille
	}
	return f, nil
}

// fnPiecesMaxCfxs bounds a curve's piece count (a corrupt count is refused, not walked).
const fnPiecesMaxCfxs = 64

// fonctionsCfxs reads the pitch influence and compensation blocks of a `cfxs` root.
func fonctionsCfxs(raw []byte) (tangage, compensation FonctionCfxs, err error) {
	ti, err := meilleurTagInfo(raw)
	if err != nil {
		return tangage, compensation, fmt.Errorf("himap: %s : %w", GroupeReglagesCamera, err)
	}
	racine, err := ti.rootBlockIndex()
	if err != nil {
		return tangage, compensation, err
	}
	a, taille := ti.blockAbs(racine)
	if cfxsOffCompensation+cfxsOffFonctionDonnees+4 > taille || a+taille > len(raw) {
		return tangage, compensation, fmt.Errorf("himap: %s : bloc racine de %#x o", GroupeReglagesCamera, taille)
	}
	donnees := ti.donneesDuChamp(racine)
	lit := func(off int) (FonctionCfxs, error) {
		b, ok := donnees[off+cfxsOffFonctionDonnees]
		if !ok {
			return FonctionCfxs{}, fmt.Errorf("%w: no data at %#x", ErrFonctionCfxs, off+cfxsOffFonctionDonnees)
		}
		return litFonctionCfxs(u16(raw, a+off), b)
	}
	if tangage, err = lit(cfxsOffInfluenceTangage); err != nil {
		return tangage, compensation, fmt.Errorf("pitch influence: %w", err)
	}
	if compensation, err = lit(cfxsOffCompensation); err != nil {
		return tangage, compensation, fmt.Errorf("compensation: %w", err)
	}
	return tangage, compensation, nil
}

// Where a level's compensation function comes from (CompensationExposition.Source).
const (
	CompensationDuNiveau = "level"   // the level's own block (flags bit 0 clear)
	CompensationDuDefaut = "default" // "use default": the globals' default `cfxs` block
)

// CompensationEchantillons is the number of samples exported, x = k/32 for k = 0..32.
const CompensationEchantillons = 33

// CompensationExposition is a level's exposure compensation as the game evaluates it: the
// function it uses and that function sampled across x in [0, 1], in stops.
type CompensationExposition struct {
	Source   string       // CompensationDuNiveau or CompensationDuDefaut
	Cfxs     uint32       // the `cfxs` whose function is used
	Fonction FonctionCfxs // the function used (its Drapeaux: that tag's own flags word)
	// DrapeauxNiveau: the level's own compensation flags word.
	DrapeauxNiveau uint16
}

// Echantillons: the compensation in stops at x = k/32, k = 0..32.
func (c CompensationExposition) Echantillons() []float64 {
	out := make([]float64, CompensationEchantillons)
	for k := range out {
		out[k] = c.Fonction.Valeur(float64(k) / float64(CompensationEchantillons-1))
	}
	return out
}

// EnStops is the compensation at an adapted exposure s (stops) for the level's exposure range
// [min, max], as 0x140597123..0x140597142 normalizes it (no clamp).
func (c CompensationExposition) EnStops(s, min, max float64) float64 {
	return c.Fonction.Valeur((s - min) / (max - min))
}

// resoutCompensation resolves a level's compensation: its own function unless its flags set
// "use default", then the default `cfxs`'s function, whatever that one's flags say (the exe
// falls back from the level record to the caller's fifth argument, the same record on the
// normal path, then to the sixth without testing it, 0x1405961a9..0x1405961c8). defaut nil:
// no default readable, the level's own function is kept.
func resoutCompensation(niveau FonctionCfxs, cfxs uint32, defaut *FonctionCfxs, idDefaut uint32) CompensationExposition {
	c := CompensationExposition{Source: CompensationDuNiveau, Cfxs: cfxs, Fonction: niveau, DrapeauxNiveau: niveau.Drapeaux}
	if niveau.ParDefaut() && defaut != nil {
		c.Source, c.Cfxs, c.Fonction = CompensationDuDefaut, idDefaut, *defaut
	}
	return c
}

// compensationFormule documents the export's evaluation for its readers.
const compensationFormule = "stops = min + (max - min) * v(x), x = (E - exposureMin) / (exposureMax - exposureMin) unclamped, " +
	"v = the first piece with end >= x (kind 4: c0 x + c1; 7: cubic in x; 10: cubic in u = sign(t)|t|^exponent, t = (x - start)/width), " +
	"clamped to [0, 1] when functionFlags & 4; E += stops + offset before exp2"

// extrasCompensation is the `compensation` object of levelupExposure (nil without one).
func extrasCompensation(c *CompensationExposition) map[string]any {
	if c == nil {
		return nil
	}
	f := c.Fonction
	m := map[string]any{
		"source": c.Source, "cfxs": c.Cfxs, "levelFlags": c.DrapeauxNiveau,
		"type": f.Type, "functionFlags": f.DrapeauxFonction, "min": f.Min, "max": f.Max,
		"samples": c.Echantillons(), "formula": compensationFormule,
	}
	if len(f.Morceaux) > 0 {
		m["pieces"] = f.Morceaux
	}
	return m
}
