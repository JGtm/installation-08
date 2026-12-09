// Package himap — brouillard.go: a level's volumetric fog, read from the game.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from infinite-library 250aee0-era
// brouillard.go; comments translated to English.
//
// SOURCES (Z-15/Halo-Infinite-Tag-Editor layouts `fogg.xml` and `dwsg.xml`, cited, never copied;
// offsets measured on this build, ui/mainmenu_sn05, 2026-11-22):
//
//   - A structure's `LigS` names its `fogg` ("Fog Settings") in the reference after the camera
//     reference (ligsOffCamera + ligsEcartBrouillard).
//   - The `fogg`: a 432-byte root block (the Z-15 layout counts 552: the "fog globals" and the
//     per-cluster parameters, 120 bytes, are gone); the volumetric block at +0xD4, its fade at
//     +0x164.
//   - A level's `dwsg` (soleil.go) can override it: a 6280-byte root block, "Global State" u32
//     flags at +0x48 (bit 8 "Override Fog"); "Dynamic Fog" u16 flags at +0x778 (bit 5 "Override
//     Volumetric Fog", bit 6 "Override Volumetric Fog Fade"); the volumetric block: per-field
//     replace u32 flags at +0x888, then the block at +0x88C; the fade: u8 flags at +0x91C, values
//     at +0x920. Measured anchor: the "Dynamic Fog"'s two TagBlock fields (ground- and
//     sky-fog functions) are at +0x838 and +0x874 in the tag, at +0x6E0 and +0x71C in Z-15: the
//     whole block is shifted 0x158.
//
// The volumetric block has the same shape in both tags:
//
//	+0x00 flags u32 (bit 0 "Enabled")   +0x04 color 1 (3 f32)   +0x10 color 2 (3 f32)
//	+0x1C density   +0x20 indirect light   +0x24 lights   +0x28 ambient   +0x2C sun
//	+0x30 near range   +0x34 far range   +0x38 range exponent
//
// The `fogg`'s other fogs (sky, ground, ceiling, fog light, rays) are not read. The units of the
// ranges and of the density are not measured: the ranges are read in game units (those of the
// `dwsg` positions and of the scenarios), the density per game unit.
package himap

import (
	"errors"
	"fmt"
)

// GroupeBrouillard: the tag group of the fog settings.
const GroupeBrouillard = "fogg"

const (
	// ligsEcartBrouillard: from the `LigS` camera reference to its fog reference.
	ligsEcartBrouillard = 0x1C

	foggTailleRacine    = 432
	foggOffVolumetrique = 0xD4
	foggOffFondu        = 0x164

	dwsgTailleRacine        = 6280
	dwsgOffEtatDrapeaux     = 0x48
	dwsgEtatRemplaceBrouill = 1 << 8
	dwsgOffBrouillDrapeaux  = 0x778
	dwsgBrouillVolumetrique = 1 << 5
	dwsgBrouillFondu        = 1 << 6
	dwsgOffVolRemplace      = 0x888
	dwsgOffVolumetrique     = 0x88C
	dwsgOffFonduRemplace    = 0x91C
	dwsgOffFondu            = 0x920

	volOffDrapeaux  = 0x00
	volOffCouleur1  = 0x04
	volOffCouleur2  = 0x10
	volOffDensite   = 0x1C
	volOffIndirecte = 0x20
	volOffLumieres  = 0x24
	volOffAmbiante  = 0x28
	volOffSoleil    = 0x2C
	volOffProche    = 0x30
	volOffLointain  = 0x34
	volOffExposant  = 0x38
	volActif        = 1 << 0
	volTerrain      = 1 << 1 // LOCAL-CHANGE: the terrain density factor's gate.
)

// LOCAL-CHANGE: the distance ramps and noise remap use four scalar fields each.
type FogRamp struct{ From, To, Near, Far float64 }
type FogRemap struct{ InMin, InMax, OutMin, OutMax float64 }

// Brouillard: a level's volumetric fog, its structure's `fogg` overridden field by field by the
// level's `dwsg` where that declares it.
type Brouillard struct {
	Actif               bool
	Couleur1, Couleur2  [3]float64
	Densite             float64
	Indirecte, Lumieres float64
	Ambiante, Soleil    float64
	Proche, Lointain    float64
	Exposant            float64
	InScatterScale      float64
	// LOCAL-CHANGE: the terrain density factor (flags bit 1, +0x44 low, +0x48 high, +0x4c max
	// height, +0x50 exponent; the fill 0x1406596d4, Library breaker-volumetric.md).
	TerrainOn                                        bool
	TerrainLow, TerrainHigh, TerrainMaxH, TerrainExp float64
	NoiseRemap                                       FogRemap
	NaturalRamp, LocalRamp                           FogRamp
	DebutFondu, PlageFondu                           float64
	// Fogg, Dwsg: the tags read (0: none); Remplace: the `dwsg` replaced at least one field.
	Fogg, Dwsg uint32
	Remplace   bool
	Forge      bool // LOCAL-CHANGE: a Forge volumetric field replaced the level's value.
	// Profondeur: the depth fog (LOCAL-CHANGE, brouillard_profondeur.go).
	Profondeur BrouillardProfondeur
	// Rayons: the crepuscular rays (LOCAL-CHANGE, feat/god-rays, rayons_crepusculaires.go).
	Rayons RayonsCrepusculaires
}

// AppliqueForge applies the declared Forge volumetric fields (LOCAL-CHANGE).
func (b *Brouillard) AppliqueForge(a *AtmosphereForge) {
	if b == nil || a == nil {
		return
	}
	if a.VolumetricEnabled != nil {
		b.Actif, b.Forge = *a.VolumetricEnabled, true
	}
	for _, c := range []struct{ src, dst *float64 }{{a.VolumetricDensity, &b.Densite}, {a.VolumetricNear, &b.Proche}, {a.VolumetricFar, &b.Lointain}} {
		if c.src != nil {
			*c.dst, b.Forge = *c.src, true
		}
	}
	// LOCAL-CHANGE (fix/look-audit): the Forge volumetric fog color sets both colors (DWS 0x3f and
	// 0x40 from one pick, thunk 0x1423907e6).
	if a.VolumetricColorRgb != nil {
		b.Couleur1, b.Couleur2, b.Forge = *a.VolumetricColorRgb, *a.VolumetricColorRgb, true
	}
}

// champsVolumetriques: the volumetric block's fields in the order of the `dwsg` replace bits
// (bit 0 the flags, then one bit per field).
func (b *Brouillard) champsVolumetriques() []*float64 {
	return []*float64{nil, nil, nil, &b.Densite, &b.Indirecte, &b.Lumieres, &b.Ambiante, &b.Soleil,
		&b.Proche, &b.Lointain, &b.Exposant}
}

// litVolumetrique reads the volumetric block at offset a of raw into b, only the fields whose bit
// is set in masque (all: ^0).
func (b *Brouillard) litVolumetrique(raw []byte, a int, masque uint32) {
	if masque&1 != 0 {
		b.Actif = u32(raw, a+volOffDrapeaux)&volActif != 0
		b.TerrainOn = u32(raw, a+volOffDrapeaux)&volTerrain != 0 // LOCAL-CHANGE
	}
	if masque&(1<<1) != 0 {
		b.Couleur1 = [3]float64{f32(raw, a+volOffCouleur1), f32(raw, a+volOffCouleur1+4), f32(raw, a+volOffCouleur1+8)}
	}
	if masque&(1<<2) != 0 {
		b.Couleur2 = [3]float64{f32(raw, a+volOffCouleur2), f32(raw, a+volOffCouleur2+4), f32(raw, a+volOffCouleur2+8)}
	}
	offs := []int{0, 0, 0, volOffDensite, volOffIndirecte, volOffLumieres, volOffAmbiante, volOffSoleil,
		volOffProche, volOffLointain, volOffExposant}
	for i, p := range b.champsVolumetriques() {
		if p != nil && masque&(1<<i) != 0 {
			*p = f32(raw, a+offs[i])
		}
	}
	// LOCAL-CHANGE: the later scalar fields continue the replace-bit order.
	fields := map[int]*float64{
		0x40: &b.InScatterScale,
		0x44: &b.TerrainLow, 0x48: &b.TerrainHigh, 0x4c: &b.TerrainMaxH, 0x50: &b.TerrainExp,
		0x5c: &b.NoiseRemap.InMin, 0x60: &b.NoiseRemap.InMax, 0x64: &b.NoiseRemap.OutMin, 0x68: &b.NoiseRemap.OutMax,
		0x70: &b.NaturalRamp.From, 0x74: &b.NaturalRamp.To, 0x78: &b.NaturalRamp.Near, 0x7c: &b.NaturalRamp.Far,
		0x80: &b.LocalRamp.From, 0x84: &b.LocalRamp.To, 0x88: &b.LocalRamp.Near, 0x8c: &b.LocalRamp.Far,
	}
	for off, field := range fields {
		if masque&(1<<uint(off/4-4)) != 0 {
			*field = f32(raw, a+off)
		}
	}
}

// racineDe renders the start of a tag's root block for group g, checked at size t.
func racineDe(raw []byte, g string, t int) (int, error) {
	ti, err := meilleurTagInfo(raw)
	if err != nil {
		return 0, fmt.Errorf("himap: %s: %w", g, err)
	}
	r, err := ti.rootBlockIndex()
	if err != nil {
		return 0, err
	}
	a, taille := ti.blockAbs(r)
	if taille != t || a+taille > len(raw) {
		return 0, fmt.Errorf("himap: %s: root block of %d bytes, %d expected", g, taille, t)
	}
	return a, nil
}

// litBrouillardFogg reads the volumetric fog of a `fogg` tag.
func litBrouillardFogg(raw []byte) (Brouillard, error) {
	a, err := racineDe(raw, GroupeBrouillard, foggTailleRacine)
	if err != nil {
		return Brouillard{}, err
	}
	var b Brouillard
	b.litVolumetrique(raw, a+foggOffVolumetrique, ^uint32(0))
	b.DebutFondu, b.PlageFondu = f32(raw, a+foggOffFondu), f32(raw, a+foggOffFondu+4)
	b.Profondeur = litProfondeurFogg(raw, a) // LOCAL-CHANGE: the depth fog.
	b.Rayons = litRayonsFogg(raw, a)         // LOCAL-CHANGE (feat/god-rays): the crepuscular rays.
	return b, nil
}

// remplaceParDwsg applies to b the fields the `dwsg` raw overrides.
func remplaceParDwsg(b *Brouillard, raw []byte) error {
	a, err := racineDe(raw, GroupeEtatDuMonde, dwsgTailleRacine)
	if err != nil {
		return err
	}
	litBiaisDwsg(&b.Profondeur, raw, a) // LOCAL-CHANGE (fix/fog-bias): ungated, before the Global State gate.
	if u32(raw, a+dwsgOffEtatDrapeaux)&dwsgEtatRemplaceBrouill == 0 {
		return nil
	}
	d := u16(raw, a+dwsgOffBrouillDrapeaux)
	remplaceProfondeurDwsg(&b.Profondeur, raw, a, d) // LOCAL-CHANGE: the depth fog.
	if d&dwsgBrouillVolumetrique != 0 {
		if m := uint32(u32(raw, a+dwsgOffVolRemplace)); m != 0 {
			b.litVolumetrique(raw, a+dwsgOffVolumetrique, m)
			b.Remplace = true
		}
	}
	if d&dwsgBrouillFondu != 0 {
		m := raw[a+dwsgOffFonduRemplace]
		if m&1 != 0 {
			b.DebutFondu, b.Remplace = f32(raw, a+dwsgOffFondu), true
		}
		if m&2 != 0 {
			b.PlageFondu, b.Remplace = f32(raw, a+dwsgOffFondu+4), true
		}
	}
	return nil
}

// foggDeLigS renders the `fogg` a `LigS` tag names (0: none).
func foggDeLigS(raw []byte) (uint32, error) {
	a, err := racineDeLigS(raw)
	if err != nil {
		return 0, err
	}
	return idReference(raw, a+ligsOffCamera+ligsEcartBrouillard), nil
}

// racineDeLigS renders the start of a `LigS` root block long enough for its two references.
func racineDeLigS(raw []byte) (int, error) {
	ti, err := meilleurTagInfo(raw)
	if err != nil {
		return 0, fmt.Errorf("himap: %s: %w", GroupeReglagesLumiere, err)
	}
	r, err := ti.rootBlockIndex()
	if err != nil {
		return 0, err
	}
	a, taille := ti.blockAbs(r)
	if ligsOffCamera+ligsEcartBrouillard+refOffGlobalID+4 > taille || a+taille > len(raw) {
		return 0, fmt.Errorf("himap: %s: root block of %#x bytes", GroupeReglagesLumiere, taille)
	}
	return a, nil
}

// ErrSansBrouillard: the level names no fog settings.
var ErrSansBrouillard = errors.New("himap: no fog settings")

// LitBrouillard renders the played structure's volumetric fog of a level: the `fogg` its `LigS`
// names, overridden by the level's `dwsg`. ErrSansBrouillard when neither is named; an error when
// a named tag is missing from the modules or unreadable.
func LitBrouillard(src SourcesLumiere) (Brouillard, error) {
	var b Brouillard
	if src.ReglagesLumiere != 0 {
		raw, err := extraitDeModules(src.ModulesReglages, GroupeReglagesLumiere, src.ReglagesLumiere)
		if err != nil {
			return Brouillard{}, err
		}
		if b.Fogg, err = foggDeLigS(raw); err != nil {
			return Brouillard{}, err
		}
	}
	if b.Fogg != 0 {
		raw, err := extraitDeModules(src.ModulesReglages, GroupeBrouillard, b.Fogg)
		if err != nil {
			return Brouillard{}, err
		}
		lu, err := litBrouillardFogg(raw)
		if err != nil {
			return Brouillard{}, err
		}
		lu.Fogg = b.Fogg
		b = lu
	}
	if src.EtatDuMonde != 0 && src.ModuleEtat != "" {
		raw, err := extraitDeModules([]string{src.ModuleEtat}, GroupeEtatDuMonde, src.EtatDuMonde)
		if err != nil {
			return Brouillard{}, err
		}
		if err := remplaceParDwsg(&b, raw); err != nil {
			return Brouillard{}, err
		}
		b.Dwsg = src.EtatDuMonde
	}
	if b.Fogg == 0 && !b.Remplace && !b.Profondeur.remplace() {
		return Brouillard{}, ErrSansBrouillard
	}
	return b, nil
}

// CleBrouillardGLB: the scenes[0].extras key that carries the level's fog.
const CleBrouillardGLB = "levelupFog"

// extrasBrouillard renders the fog as read; nil when no fog was read.
func extrasBrouillard(b *Brouillard) map[string]any {
	if b == nil {
		return nil
	}
	return map[string]any{
		"enabled": b.Actif, "color1": b.Couleur1[:], "color2": b.Couleur2[:], "colorA": b.Couleur1[:], "colorB": b.Couleur2[:], "density": b.Densite,
		"inScatterScale":    b.InScatterScale,
		"terrainFog":        map[string]any{"on": b.TerrainOn, "low": b.TerrainLow, "high": b.TerrainHigh, "maxHeight": b.TerrainMaxH, "exponent": b.TerrainExp},
		"noiseRemap":        map[string]float64{"inMin": b.NoiseRemap.InMin, "inMax": b.NoiseRemap.InMax, "outMin": b.NoiseRemap.OutMin, "outMax": b.NoiseRemap.OutMax},
		"naturalRamp":       map[string]float64{"from": b.NaturalRamp.From, "to": b.NaturalRamp.To, "near": b.NaturalRamp.Near, "far": b.NaturalRamp.Far},
		"localRamp":         map[string]float64{"from": b.LocalRamp.From, "to": b.LocalRamp.To, "near": b.LocalRamp.Near, "far": b.LocalRamp.Far},
		"indirectIntensity": b.Indirecte, "lightIntensity": b.Lumieres, "ambientIntensity": b.Ambiante,
		"sunIntensity": b.Soleil, "nearRange": b.Proche, "farRange": b.Lointain, "rangeExponent": b.Exposant,
		"fadeStart": b.DebutFondu, "fadeRange": b.PlageFondu, "fogg": b.Fogg, "dwsg": b.Dwsg, "dwsgOverride": b.Remplace,
		"forgeOverride": b.Forge, // LOCAL-CHANGE: Forge volumetric overrides.
	}
}
