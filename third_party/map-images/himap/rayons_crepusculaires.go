// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — rayons_crepusculaires.go: a level's crepuscular rays (god rays), read from its fogg.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx, feat/god-rays): new file. Layout from infinite-library
// docs/research/ground-fog.md "Layout" (Z-15 fogg, checked against this build's 432-byte roots):
//
//	+0x16C flags u32 (bit 0 Enabled, bit 1 use sun direction, bit 2 world-space source)
//	+0x170 pitch   +0x174 yaw   +0x178 angular radius   +0x17C source position (3 f32)
//	+0x188 tint (3 f32)   +0x194 intensity   +0x198 saturation   +0x19C time variation
//	+0x1A0 decay   +0x1A4 maximum screen distance   +0x1A8 sample density   +0x1AC minimum caster distance
//
// The dwsg carries no crepuscular field, so the fogg's values are the ones the game blends into
// its fog state (0x1408e5ee0) and the pass 0x14084762c reads (infinite-library
// livefire-look-audit.md "God-ray pass", CONFIRMED). Live Fire (fogg a6a053d4): flags 3, intensity
// 1, tint (0.315, 0.376, 0.4), saturation 2, time variation 0.8, decay 0.2, distance 200, density
// 0.1, caster 50, angular radius 0.
package himap

const (
	foggOffRayons = 0x16C

	rayonsOffDrapeaux   = 0x00
	rayonsOffTangage    = 0x04
	rayonsOffLacet      = 0x08
	rayonsOffRayonAng   = 0x0C
	rayonsOffSource     = 0x10
	rayonsOffTeinte     = 0x1C
	rayonsOffIntensite  = 0x28
	rayonsOffSaturation = 0x2C
	rayonsOffVariation  = 0x30
	rayonsOffDeclin     = 0x34
	rayonsOffDistance   = 0x38
	rayonsOffDensite    = 0x3C
	rayonsOffLanceur    = 0x40
	rayonsTaille        = 0x44
)

// RayonsCrepusculaires: the fogg's crepuscular block as stored.
type RayonsCrepusculaires struct {
	Drapeaux                         uint32
	Tangage, Lacet, RayonAngulaire   float64
	Source                           [3]float64
	Teinte                           [3]float64
	Intensite, Saturation, Variation float64
	Declin, DistanceMax, Densite     float64
	DistanceLanceur                  float64
	Lu                               bool
}

// litRayonsFogg reads the crepuscular block of the fogg root block at offset a of raw.
func litRayonsFogg(raw []byte, a int) RayonsCrepusculaires {
	b := a + foggOffRayons
	if a < 0 || b+rayonsTaille > len(raw) {
		return RayonsCrepusculaires{}
	}
	f := func(o int) float64 { return finiProfondeur(f32(raw, b+o)) }
	r := RayonsCrepusculaires{
		Drapeaux: uint32(u32(raw, b+rayonsOffDrapeaux)),
		Tangage:  f(rayonsOffTangage), Lacet: f(rayonsOffLacet), RayonAngulaire: f(rayonsOffRayonAng),
		Intensite: f(rayonsOffIntensite), Saturation: f(rayonsOffSaturation), Variation: f(rayonsOffVariation),
		Declin: f(rayonsOffDeclin), DistanceMax: f(rayonsOffDistance), Densite: f(rayonsOffDensite),
		DistanceLanceur: f(rayonsOffLanceur), Lu: true,
	}
	for k := 0; k < 3; k++ {
		r.Source[k] = f(rayonsOffSource + 4*k)
		r.Teinte[k] = f(rayonsOffTeinte + 4*k)
	}
	return r
}

// CleRayonsGLB: the scenes[0].extras key that carries the level's crepuscular rays.
const CleRayonsGLB = "levelupLightShafts"

// extrasRayons renders the crepuscular block as read; nil when no fogg was read.
func extrasRayons(b *Brouillard) map[string]any {
	if b == nil || !b.Rayons.Lu {
		return nil
	}
	r := b.Rayons
	return map[string]any{
		"flags": r.Drapeaux, "pitch": r.Tangage, "yaw": r.Lacet, "angularRadius": r.RayonAngulaire,
		"sourcePosition": r.Source[:], "tint": r.Teinte[:], "intensity": r.Intensite,
		"saturation": r.Saturation, "timeVariation": r.Variation, "decay": r.Declin,
		"maxScreenDistance": r.DistanceMax, "sampleDensity": r.Densite, "minCasterDistance": r.DistanceLanceur,
		"fogg": b.Fogg,
	}
}
