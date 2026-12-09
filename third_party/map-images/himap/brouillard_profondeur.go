// Package himap — brouillard_profondeur.go: a level's depth (atmosphere) fog, read from the game.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file. Layout from infinite-library
// docs/research/ground-fog.md (2026-11-29, Z-15 `fogg.xml` / `dwsg.xml` checked against this
// build's 432-byte `fogg` roots and the `dwsg` anchors of brouillard.go); the shader reading in
// docs/research/depth-fog.md (this repo).
//
// The `fogg` root carries three depth-fog layers of one shape (sky +0x14, ground +0x4C, ceiling
// +0x84) and a distance bias at +0x10:
//
//	+0x00 flags u32 (bit 0 Enabled, bit 1 Camera-relative; the ceiling has Enabled only)
//	+0x04 base height   +0x08 fog height   +0x0C thickness   +0x10 falloff end
//	+0x14 color (3 f32)   +0x20 color intensity
//
// The level's `dwsg` replaces the ground and sky layers field by field: "Dynamic Fog" u16 flags at
// +0x778 (bit 3 ground, bit 4 sky; INFERRED by the flags' block order, every sampled map sets
// both), each layer's u16 replace mask four bytes before its flags (ground +0x810, sky +0x84C;
// bit 0 flags, 1 base, 2 height, 3 thickness, 4 falloff end, 5 color, 6 intensity, 7 the function
// block, which no fog shader reads), the same layer shape at +0x814 and +0x850.
package himap

import "math"

const (
	foggOffBiaisProfondeur = 0x10
	foggOffCiel            = 0x14
	foggOffSol             = 0x4C
	foggOffPlafond         = 0x84

	dwsgBrouillSol  = 1 << 3
	dwsgBrouillCiel = 1 << 4
	dwsgOffSol      = 0x814
	// dwsgOffBiaisProfondeur (LOCAL-CHANGE, fix/fog-bias): Dynamic Fog "Fog Distance bias", DWS id
	// 0x36, the fog start the game uses (Library look-fog-sky.md Q4, CONFIRMED: the world-state
	// fog record builder 0x14092d4ac copies it unconditionally into the runtime record's +0x10,
	// the slot a fogg's +0x10 fills only on scripted or fallback paths).
	dwsgOffBiaisProfondeur = 0x77C
	dwsgOffCiel            = 0x850
	// dwsgEcartMasque: from a dwsg layer's flags back to its u16 replace mask.
	dwsgEcartMasque = 4

	coucheOffDrapeaux  = 0x00
	coucheOffBase      = 0x04
	coucheOffHauteur   = 0x08
	coucheOffEpaisseur = 0x0C
	coucheOffFinChute  = 0x10
	coucheOffCouleur   = 0x14
	coucheOffIntensite = 0x20
	coucheActive       = 1 << 0
	coucheRelative     = 1 << 1
)

// CoucheProfondeur: one depth-fog layer as the tag stores it (units: game units; thickness is the
// extinction per game unit the fog LUT generator 2006a0c2 takes, ground-fog.md).
type CoucheProfondeur struct {
	Actif, RelatifCamera bool
	Base, Hauteur        float64
	Epaisseur, FinChute  float64
	Couleur              [3]float64
	Intensite            float64
}

// BrouillardProfondeur: a level's depth fog. Ciel and Sol are the `fogg`'s layers replaced field by
// field by the `dwsg` where it declares them; FoggCiel and FoggSol keep the `fogg`'s own values,
// so a viewer can draw either reading.
type BrouillardProfondeur struct {
	Ciel, Sol, Plafond CoucheProfondeur
	FoggCiel, FoggSol  CoucheProfondeur
	// Biais: the fog distance bias drawn, the dwsg's +0x77C when a dwsg was read (BiaisDwsg), else
	// the fogg's +0x10; FoggBiais keeps the fogg's. In the game a negative bias is a hard fog
	// start |bias| units out (cbAtmosphereFogShaderConstants.nearPlaneDepth), zero or positive none.
	Biais, FoggBiais float64
	BiaisDwsg        bool
	// Lu: a `fogg` was read; RemplaceCiel, RemplaceSol: the `dwsg` replaced at least one field.
	Lu, RemplaceCiel, RemplaceSol bool
}

// remplace: the `dwsg` replaced at least one depth-fog field.
func (p *BrouillardProfondeur) remplace() bool { return p.RemplaceCiel || p.RemplaceSol }

// finiProfondeur renders v, 0 when it is not a finite number (a NaN would make the GLB's JSON unwritable).
func finiProfondeur(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}

// litCouche reads the layer at offset a of raw into c, only the fields whose bit is set in masque
// (all: ^0).
func (c *CoucheProfondeur) litCouche(raw []byte, a int, masque uint32) {
	if masque&(1<<0) != 0 {
		d := u32(raw, a+coucheOffDrapeaux)
		c.Actif, c.RelatifCamera = d&coucheActive != 0, d&coucheRelative != 0
	}
	for i, f := range []struct {
		off int
		dst *float64
	}{{coucheOffBase, &c.Base}, {coucheOffHauteur, &c.Hauteur}, {coucheOffEpaisseur, &c.Epaisseur}, {coucheOffFinChute, &c.FinChute}} {
		if masque&(1<<uint(i+1)) != 0 {
			*f.dst = finiProfondeur(f32(raw, a+f.off))
		}
	}
	if masque&(1<<5) != 0 {
		for k := range c.Couleur {
			c.Couleur[k] = finiProfondeur(f32(raw, a+coucheOffCouleur+4*k))
		}
	}
	if masque&(1<<6) != 0 {
		c.Intensite = finiProfondeur(f32(raw, a+coucheOffIntensite))
	}
}

// litProfondeurFogg reads the depth fog of the `fogg` root block at offset a of raw.
func litProfondeurFogg(raw []byte, a int) BrouillardProfondeur {
	var p BrouillardProfondeur
	p.Ciel.litCouche(raw, a+foggOffCiel, ^uint32(0))
	p.Sol.litCouche(raw, a+foggOffSol, ^uint32(0))
	p.Plafond.litCouche(raw, a+foggOffPlafond, ^uint32(0))
	p.Plafond.RelatifCamera = false // the ceiling declares Enabled only
	p.FoggCiel, p.FoggSol = p.Ciel, p.Sol
	p.Biais = finiProfondeur(f32(raw, a+foggOffBiaisProfondeur))
	p.FoggBiais = p.Biais
	p.Lu = true
	return p
}

// litBiaisDwsg (LOCAL-CHANGE, fix/fog-bias) takes the fog distance bias from the dwsg root block
// at offset a of raw: no flag gates it (look-fog-sky.md Q4).
func litBiaisDwsg(p *BrouillardProfondeur, raw []byte, a int) {
	if a < 0 || a+dwsgOffBiaisProfondeur+4 > len(raw) {
		return
	}
	p.Biais, p.BiaisDwsg = finiProfondeur(f32(raw, a+dwsgOffBiaisProfondeur)), true
}

// remplaceProfondeurDwsg applies to p the ground and sky fields the `dwsg` root block at offset a
// of raw replaces, given its "Dynamic Fog" flags d (the caller has checked Global State bit 8).
func remplaceProfondeurDwsg(p *BrouillardProfondeur, raw []byte, a int, d uint16) {
	for _, l := range []struct {
		bit  uint16
		off  int
		dst  *CoucheProfondeur
		flag *bool
	}{{dwsgBrouillSol, dwsgOffSol, &p.Sol, &p.RemplaceSol}, {dwsgBrouillCiel, dwsgOffCiel, &p.Ciel, &p.RemplaceCiel}} {
		if d&l.bit == 0 {
			continue
		}
		if m := uint32(u16(raw, a+l.off-dwsgEcartMasque)) & 0x7f; m != 0 {
			l.dst.litCouche(raw, a+l.off, m)
			*l.flag = true
		}
	}
}

// CleBrouillardProfondeurGLB: the scenes[0].extras key that carries the level's depth fog.
const CleBrouillardProfondeurGLB = "levelupDepthFog"

func extrasCouche(c CoucheProfondeur) map[string]any {
	return map[string]any{
		"enabled": c.Actif, "cameraRelative": c.RelatifCamera, "base": c.Base, "height": c.Hauteur,
		"thickness": c.Epaisseur, "falloffEnd": c.FinChute, "color": c.Couleur[:], "intensity": c.Intensite,
	}
}

// extrasBrouillardProfondeur renders the depth fog as read; nil when none was read.
func extrasBrouillardProfondeur(b *Brouillard) map[string]any {
	if b == nil || (!b.Profondeur.Lu && !b.Profondeur.remplace()) {
		return nil
	}
	p := b.Profondeur
	return map[string]any{
		"sky": extrasCouche(p.Ciel), "ground": extrasCouche(p.Sol), "ceiling": extrasCouche(p.Plafond),
		"foggSky": extrasCouche(p.FoggCiel), "foggGround": extrasCouche(p.FoggSol),
		"distanceBias": p.Biais, "foggDistanceBias": p.FoggBiais, "dwsgDistanceBias": p.BiaisDwsg,
		"dwsgSky": p.RemplaceCiel, "dwsgGround": p.RemplaceSol,
		"fogg": b.Fogg, "dwsg": b.Dwsg,
	}
}
