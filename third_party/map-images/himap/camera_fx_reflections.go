// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.
// Package himap — camera_fx_reflections.go : the `cfxs` root's "deferred_reflections_settings"
// block (Z-15 `cfxs.xml`), the source of the game's reflection pass constants.
//
// Layout (Z-15 field order, offsets measured on the installation's `cfxs` 0000005d, 1a6b8b19,
// d3792499 and 8529952c with libtool `tag`; the Z-15 alignment patch misplaces the block start by
// one field, the values below are the real ones):
//
//	+0x170 block flags u16 (bit 0 "use default (ignore these values)", bit 4 fixed, bit 5 enabled),
//	       then 2 bytes of padding
//	+0x174 deferred reflection flags u32 (bit 0 Enabled, bit 1 Include Transparents)
//	+0x178 Intensity            +0x17C Intensity First Person
//	+0x180 Fade to Cubemap      +0x184 Border Fade Size
//	+0x188 Ray Steps (scalable setting, 0x2C bytes)
//	+0x1B4 Mip Blur Distance Scale  +0x1B8 Depth thickness
//	+0x1BC SSR Near Fade Distance   +0x1C0 SSR Far Fade Distance
//	+0x1C4 SSR Roughness Threshold  +0x1C8 SSR Tonemap Strength  +0x1CC SSR Tonemap Clamp
//	+0x1D0 Resolution (scalable setting)
//	+0x1FC SSR Enabled: Type u8, then per quality (Low, Medium, High, Ultra) one byte flag per
//	       player count (single player first), bit 0 True
//
// What the game does with it (HaloInfinite.exe, SHA-256 5da518ec..., CONFIRMED): the frame's
// camera settings hold this block from +0x174 at [view + 0x14d8] + 0x69c (the call 0x141f65639).
// The SSR constants (0x1404d1b84, cbPrepareScreenSpaceReflectionsConstants) take @48 far fade
// <- +0x4c, @52 roughness threshold <- +0x50, @56 intensity first person <- +0x8, @60 intensity
// <- +0x4; the cube map pass constants (0x140690a18, cbDeferredReflectionShaderConstants) take @52
// intensity <- +0x4, @56 intensity first person <- +0x8, @64 fade to cubemap <- +0xc, @68 mip blur
// distance scale <- +0x40, @72 near fade <- +0x48, @76 far fade <- +0x4c. Offsets relative to
// +0x174, so the values are the tag's, field for field.
package himap

// The block's offsets in the `cfxs` root.
const (
	cfxsOffReflexions          = 0x170
	cfxsOffReflexionsFlags     = 0x174
	cfxsOffReflexionsIntensite = 0x178
	cfxsOffReflexionsPremiere  = 0x17C
	cfxsOffReflexionsFondu     = 0x180
	cfxsOffReflexionsBord      = 0x184
	cfxsOffReflexionsMip       = 0x1B4
	cfxsOffReflexionsEpaisseur = 0x1B8
	cfxsOffSSRProche           = 0x1BC
	cfxsOffSSRLoin             = 0x1C0
	cfxsOffSSRRugosite         = 0x1C4
	cfxsOffSSRTonemapForce     = 0x1C8
	cfxsOffSSRTonemapPlafond   = 0x1CC
	// cfxsOffSSRActif : the SSR Enabled scalable setting's Type byte; the single-player flag of
	// quality q (0 Low .. 3 Ultra) is at +1 + 4 q.
	cfxsOffSSRActif = 0x1FC
)

// ReglagesReflexions : the "deferred_reflections_settings" block as the game reads it.
type ReglagesReflexions struct {
	Drapeaux          uint16  // block flags (BlocParDefaut ...)
	Differe           uint32  // deferred reflection flags (bit 0 Enabled, bit 1 Include Transparents)
	Intensite         float64 // Intensity (both passes' m_deferredReflectionIntensity)
	IntensitePremiere float64 // Intensity First Person (m_deferredReflectionIntensityFirstPerson)
	FonduCube         float64 // Fade to Cubemap (m_fadeToCubemap)
	Bord              float64 // Border Fade Size
	FlouMip           float64 // Mip Blur Distance Scale (m_mipBlurDistanceScale)
	Epaisseur         float64 // Depth thickness
	SSRProche         float64 // SSR Near Fade Distance (m_nearFadeDistance)
	SSRLoin           float64 // SSR Far Fade Distance (m_ssrFarFadeDistance, m_farFadeDistance)
	SSRRugosite       float64 // SSR Roughness Threshold (m_ssrRoughnessThreshold)
	SSRTonemapForce   float64 // SSR Tonemap Strength
	SSRTonemapPlafond float64 // SSR Tonemap Clamp
	SSRActif          [4]bool // SSR Enabled, single player, Low .. Ultra
	Source            string  // BloomDuNiveau, BloomDuDefaut or BloomStocke
}

// litReflexions reads the block of the `cfxs` root that starts at `a` (size checked by the
// caller), as stored.
func litReflexions(raw []byte, a int) ReglagesReflexions {
	r := ReglagesReflexions{
		Drapeaux:          u16(raw, a+cfxsOffReflexions),
		Differe:           uint32(u32(raw, a+cfxsOffReflexionsFlags)),
		Intensite:         f32(raw, a+cfxsOffReflexionsIntensite),
		IntensitePremiere: f32(raw, a+cfxsOffReflexionsPremiere),
		FonduCube:         f32(raw, a+cfxsOffReflexionsFondu),
		Bord:              f32(raw, a+cfxsOffReflexionsBord),
		FlouMip:           f32(raw, a+cfxsOffReflexionsMip),
		Epaisseur:         f32(raw, a+cfxsOffReflexionsEpaisseur),
		SSRProche:         f32(raw, a+cfxsOffSSRProche),
		SSRLoin:           f32(raw, a+cfxsOffSSRLoin),
		SSRRugosite:       f32(raw, a+cfxsOffSSRRugosite),
		SSRTonemapForce:   f32(raw, a+cfxsOffSSRTonemapForce),
		SSRTonemapPlafond: f32(raw, a+cfxsOffSSRTonemapPlafond),
		Source:            BloomDuNiveau,
	}
	for q := range 4 {
		r.SSRActif[q] = raw[a+cfxsOffSSRActif+1+4*q]&1 != 0
	}
	if r.Drapeaux&BlocParDefaut != 0 {
		r.Source = BloomStocke
	}
	return r
}

// resoutReflexions : the level's block, or the globals' default `cfxs` block (defaut, nil when
// none is readable) when the level's says "use default" and the default's does not; the stored
// values otherwise. Same rule as the bloom (resoutBloom, INFERRED meaning of "default").
func resoutReflexions(niveau ReglagesReflexions, defaut *ReglagesReflexions) ReglagesReflexions {
	if niveau.Drapeaux&BlocParDefaut == 0 {
		niveau.Source = BloomDuNiveau
		return niveau
	}
	if defaut != nil && defaut.Drapeaux&BlocParDefaut == 0 {
		out := *defaut
		out.Source = BloomDuDefaut
		return out
	}
	niveau.Source = BloomStocke
	return niveau
}

// reflexionsDefaut reads the globals' default `cfxs` block; nil when none is readable.
func reflexionsDefaut(modules []string) *ReglagesReflexions {
	_, raw, ok := cfxsParDefautBrut(modules)
	if !ok {
		return nil
	}
	a, err := racineCfxs(raw)
	if err != nil {
		return nil
	}
	r := litReflexions(raw, a)
	return &r
}

// extrasReflexionsCamera : the block as published under `levelupCameraFX.reflections`.
func extrasReflexionsCamera(r *ReglagesReflexions) map[string]any {
	if r == nil {
		return nil
	}
	return map[string]any{
		"flags": r.Drapeaux, "deferredFlags": r.Differe,
		"intensity": r.Intensite, "intensityFirstPerson": r.IntensitePremiere,
		"fadeToCubemap": r.FonduCube, "borderFadeSize": r.Bord,
		"mipBlurDistanceScale": r.FlouMip, "depthThickness": r.Epaisseur,
		"ssrNearFadeDistance": r.SSRProche, "ssrFarFadeDistance": r.SSRLoin,
		"ssrRoughnessThreshold": r.SSRRugosite,
		"ssrTonemapStrength":    r.SSRTonemapForce, "ssrTonemapClamp": r.SSRTonemapPlafond,
		"ssrEnabled": r.SSRActif[:], "source": r.Source,
	}
}
