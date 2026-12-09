// Package himap — hologram.go : LOCAL-CHANGE (infinite-theater-3d, onyx), ported from
// infinite-library commit e3eca56d ("fix(textures,viewer): draw the Energy Sword blade with the
// game's Hologram program", merged to its main, branch fix/sword-blade; docs/SOLVED.md "Energy
// Sword blade" has the full derivation).
//
// The game's generic "Hologram" material (shdv 4be4892a / fe07bc61, both of the Energy Sword's
// blades and hilts, and the Gravity Hammer's energy parts): read from the forward pixel program's
// DXIL reflection and its decompiled math. Detected STRUCTURALLY, the way this package already
// tells layered shaders and hard-surface shaders apart by name: a shader whose declared
// parameters put base_intensity, edge_intensity and emissive_strength at the Hologram's own bytes
// (336, 292, 400) of $Globals is a Hologram, whatever material binds it — not by shader ID, so a
// future tag that shares the layout is read the same way.
//
// Only the BLADE half of the family is ported here (a material that binds the shader's
// runtimeHologramAlphaTexture an image: its own alpha/shape mask). A HILT (the family's other
// kind, which leaves that texture at the one-pixel default and glows from an accent mask instead,
// infinite-library textures/plasma.go EmissiveMetal) is not read by this pass: onyx's existing
// untextured tinted-glass fallback (glb.go materiauGLTF) keeps drawing it, as it did before.
//
// The byte offsets below (hologramTextures, hologramValues, hologramFlags, hologramRevealColor,
// hologramPaletteHue) are the SAME shader's SAME $Globals layout the Library already measured:
// ported 1:1, not re-measured, since onyx's `mat ` reader and the Library's both read the game's
// raw postprocess constants array.
package himap

// nomBaseIntensite, nomEdgeIntensite, nomEmissiveStrength: the three reals every material of the
// energy-weapon family declares (StringID hashes of their text, infinite-library textures/plasma.go
// paramBaseIntensity/paramEdgeIntensity/paramEmissiveStrength). nomHologramAlpha,
// nomHologramPalette: the two textures that tell a blade from a hilt (paramHologramAlpha /
// paramPalette there).
const (
	nomBaseIntensite    = 0x9adf53b5 // base_intensity
	nomEdgeIntensite    = 0x4528dc21 // edge_intensity
	nomEmissiveStrength = 0xe01c629f // emissive_strength
	nomHologramAlpha    = 0x3da54335 // runtimeHologramAlphaTexture
	nomHologramPalette  = 0x2b8e38fa // Palette
)

// hologramTextures are the Hologram's textures, by the role the viewer's shader (energyField3d.ts)
// samples them for, and the byte of each one's declared index (slot) and of its transform
// register in the material's $Globals.
var hologramTextures = []struct {
	role        string
	slot, xform int
}{
	{"uvDistort", 112, 128}, {"tex01", 148, 160}, {"flowmap", 180, 192},
	{"flowOffset", 212, 224}, {"texAlpha", 248, 272}, {"reveal", 296, 320},
	{"tex02", 364, 384}, {"palette", 416, 432},
}

// hologramValues are the Hologram's scalars the forward program reads, by the viewer's name, at
// their byte in $Globals.
var hologramValues = []struct {
	name string
	byte int
}{
	{"tex01Dist", 92}, {"masterEdges", 96}, {"revealEdge", 100}, {"flowSpeed", 104},
	{"alphaDist", 108}, {"tex01Speed", 144}, {"flowStrength", 176}, {"distortSpeed", 240},
	{"offsetStrength", 244}, {"edge", 292}, {"base", 336}, {"fade", 352}, {"tex02Speed", 356},
	{"tex02Dist", 360}, {"emissive", 400}, {"idle", 404}, {"tex01Power", 408}, {"tex02Power", 412},
	{"alphaMultiplier", 448}, {"paletteV", 452}, {"noonExposure", 456}, {"midnightExposure", 460},
	{"noonExposureMult", 464}, {"midnightExposureMult", 468},
}

// hologramFlags are the Hologram's bools (a nonzero word is true).
var hologramFlags = []struct {
	name string
	byte int
}{{"flipFlowV", 208}, {"flipAlphaV", 288}}

// The Hologram's two linear colors.
const (
	hologramRevealColor = 340
	hologramPaletteHue  = 480
)

// HologramClamped are the textures the viewer's shader samples clamped to their edge; the others
// wrap.
var HologramClamped = map[string]bool{"palette": true, "reveal": true}

// HologramExposure stands for the game's per-view exposure, which the forward program multiplies
// the color by last; this package reads no such value from the data.
// assumption: ported from infinite-library textures/hologram.go HologramExposure (chosen by eye
// there, against Jordan's reference, under the Library's own Neutral tone map). onyx tone maps
// with ACES, not Neutral, so this number is a starting point for the live look, not a measured
// match; the lead should check it on screen (CLAUDE.md "Visual changes: live first") before
// trusting it.
const HologramExposure = 0.5

// Hologramme is what a blade of the game's Hologram material gives the GLB (glb_couches.go
// hologramExtras): its textures (bitmap GlobalIDs, by role), each one's transform, its scalars
// and flags by name, its two colors (linear), its blend, and the values the game animates with
// time.
type Hologramme struct {
	Textures   map[string]uint32
	Transforms map[string]Transfo
	Values     map[string]float32
	// RevealColor is Reveal_Edge_Grad_Color, PaletteHue paletteHue (both linear).
	RevealColor, PaletteHue [3]float32
	// Additive: the material adds its light over what is behind it (the material's blend mode);
	// otherwise it is alpha blended over it.
	Additive bool
	// Scrolls are the values the game animates with time (hologramFonctions).
	Scrolls []HologramScroll
}

// HologramScroll is a Hologramme value the game animates with time: a sawtooth from From to To,
// Frequency times a second. Target is a value's name, or a texture role whose transform
// component Component (0 scale x, 1 scale y, 2 offset x, 3 offset y) it writes; Component is -1
// for a value.
type HologramScroll struct {
	Target              string
	Component           int
	From, To, Frequency float32
}

// hologramLayout says whether a shader's declared parameters sit at the Hologram's $Globals
// bytes: base_intensity at 336, edge_intensity at 292, emissive_strength at 400. Only then are the
// other bytes read as its fields.
func hologramLayout(params ParametresShader) bool {
	return params[nomBaseIntensite] == 336 && params[nomEdgeIntensite] == 292 && params[nomEmissiveStrength] == 400
}

// hologramDuShader reads a material's Hologramme from its shader's declared parameters `params`
// and its postprocess `pp`: nil for a shader that is not the Hologram layout, or a material that
// binds no shape (runtimeHologramAlphaTexture) — a hilt, which this pass does not draw as a
// Hologram (see the package doc).
func hologramDuShader(params ParametresShader, pp postprocessLu, additive bool) *Hologramme {
	if !hologramLayout(params) {
		return nil
	}
	alphaSlot, ok := params[nomHologramAlpha]
	if !ok {
		return nil
	}
	if _, bound := pp.textures[alphaSlot]; !bound {
		return nil // a hilt: the shape texture is left at the shader's one-pixel default
	}
	h := &Hologramme{Textures: map[string]uint32{}, Transforms: map[string]Transfo{}, Values: map[string]float32{}, Additive: additive}
	c := lecteurConstantes(pp.constantes)
	for _, tx := range hologramTextures {
		id, ok := pp.textures[tx.slot]
		if !ok || id == 0 {
			continue
		}
		h.Textures[tx.role] = id
		h.Transforms[tx.role] = c.transfo(tx.xform)
	}
	if h.Textures["texAlpha"] == 0 || h.Textures["palette"] == 0 {
		return nil // no shape or no palette to draw: not a usable blade
	}
	for _, v := range hologramValues {
		h.Values[v.name] = c.f(v.byte)
	}
	for _, f := range hologramFlags {
		if c.u32(f.byte) != 0 {
			h.Values[f.name] = 1
		} else {
			h.Values[f.name] = 0
		}
	}
	h.RevealColor = c.rgb(hologramRevealColor)
	h.PaletteHue = c.rgb(hologramPaletteHue)
	hologramFonctions(h, pp.animes)
	return h
}

// hologramTarget names what the constant at byte b is: a value's name (component -1), or a
// texture role and the component of its transform; "" when the Hologram does not read it.
func hologramTarget(b int) (string, int) {
	for _, v := range hologramValues {
		if v.byte == b {
			return v.name, -1
		}
	}
	for _, tx := range hologramTextures {
		if b >= tx.xform && b < tx.xform+16 {
			return tx.role, (b - tx.xform) / 4
		}
	}
	return "", 0
}

// hologramFonctions applies the material's animated constants (emissif_fonctions.go ParametreAnime,
// the same function/routing blocks a light's animation reads) to h. A function of an object input
// (the Energy Sword's Sword_Fade_Control and Sword_Idle_Override, read from two of the weapon's
// own functions) with an identity curve (type 0) is baked at its value when the weapon is drawn
// (ParametreAnime.Fonction.Max, the "to" end an object input of 1 reaches): the blade the build
// shows is the one in a Spartan's hand, fully lit, the Library's own reading. A periodic function
// of time (the scroll of Tex_02's V offset) becomes a HologramScroll at its first wave's
// frequency. Any other function leaves the stored constant.
func hologramFonctions(h *Hologramme, animes []ParametreAnime) {
	for _, p := range animes {
		target, comp := hologramTarget(p.Octet)
		if target == "" {
			continue
		}
		switch {
		case p.Entree != 0 && p.Fonction.Type == 0:
			h.set(target, comp, p.Fonction.Max)
		case p.Entree == 0 && p.Fonction.Type == fonctionPeriodique && len(p.Fonction.Periodiques) > 0:
			h.Scrolls = append(h.Scrolls, HologramScroll{Target: target, Component: comp, From: p.Fonction.Min, To: p.Fonction.Max,
				Frequency: p.Fonction.Periodiques[0].Frequence})
		}
	}
}

// set writes a value, or a component of a texture's transform (0 scale x, 1 scale y, 2 offset x,
// 3 offset y).
func (h *Hologramme) set(target string, comp int, v float32) {
	if comp < 0 {
		h.Values[target] = v
		return
	}
	t, ok := h.Transforms[target]
	if !ok {
		return
	}
	switch comp {
	case 0:
		t.Echelle[0] = v
	case 1:
		t.Echelle[1] = v
	case 2:
		t.Decalage[0] = v
	case 3:
		t.Decalage[1] = v
	}
	h.Transforms[target] = t
}

// bitmaps rend les bitmaps liees du hologramme, sans doublon ni zero (textures_monde.go
// resoutTextures).
func (h Hologramme) bitmaps() []uint32 {
	var out []uint32
	for _, id := range h.Textures {
		if id != 0 {
			out = append(out, id)
		}
	}
	return out
}
