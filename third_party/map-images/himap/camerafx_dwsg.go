// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — camerafx_dwsg.go: the exposure part of a level's dwsg "Dynamic Camera FX" block.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.
//
// SOURCE: infinite-library docs/research/display-scale.md section 9, "The dwsg Dynamic Camera FX
// block, decoded for this build" (2026-12-03, Library 1180be07). The block starts at dwsg root
// +0x204 (Z-15 dwsg.xml says +0x1E4, 0x20 short for this build). Anchors, CONFIRMED on all six
// installed dwsg read: +0x204 u16 Camera FX override flags 0x03ff, +0x208 u32 exposure override
// flags 0x3ffff. The exe's copier into the per-view override cfxs, 0x14092d044, takes its source
// at this +0x204 base: +0x0c..+0x38 into cfxs +0x10..+0x38 (exposure flags through prevent
// fluctuation), +0x34/+0x38 into cfxs +0x38/+0x3c (sensitivity flags and value), +0x58 into the
// compensation block cfxs +0x5c. The copy is unconditional (no per-field override bit is tested
// there); only the exposure lock (+0x20C) is tested against 0.
//
//	+0x20C exposure lock      +0x210 u16 exposure flags (bit 2 "auto-adjust target")
//	+0x214 exposure (stops)   +0x218 maximum change     +0x21C blend speed
//	+0x220 minimum            +0x224 maximum            +0x228 auto-exposure screen brightness
//	+0x22C exposure offset    +0x230 sky exposure offset +0x234 prevent fluctuation time range
//	+0x238 u16 sensitivity flags                         +0x23C sensitivity
//	+0x25C u16 exposure compensation flags (its function at +0x260 is not read here)
//
// The Color Grading fields of the same block (`grade`), as stored: the game's fill of
// cbPostprocessDWSColorGradingParameters (exe 0x1406935f0) turns them into the shader's constants
// (Library look-audit-exposure.md Q2/Q3, CONFIRMED; offsets CONFIRMED by `libtool look`):
//
//	+0x36C Weight  +0x370 Exposure  +0x374 Saturation  +0x378 Contrast  +0x37C Contrast Midpoint
//	+0x380 Lift (vec3)  +0x38C Lift Luma  +0x390 Gamma (vec3)  +0x39C Gamma Luma
//	+0x3A0 Gain (vec3)  +0x3AC Gain Luma
//
// The Bloom fields of the same block (`bloom`), as stored: the copier 0x14092d044 moves them over
// the swapped-in cfxs, and the bloom blender in 0x140596ca8 reads that copy on every native map
// (infinite-library docs/research/livefire-look-audit.md "Sun glare and bloom" item 1, CONFIRMED;
// offsets as `libtool look` lookBloomFor). Each block opens with u16 flags (bit 0 "use default":
// the blender takes cfxs 0000005d's block instead):
//
//	+0x298 highlight block (+0x29C value)  +0x2A8 Highlight Offset (multiplies the highlight)
//	+0x2AC threshold block (+0x2B0)  +0x2BC ambient block (+0x2C0)  +0x2CC intensity block (+0x2D0)
//	+0x2DC layers block (+0x2E0..+0x2E8 large, medium, small)  +0x2F4 tint block (+0x2F8..+0x300)
package himap

const (
	dwsgOffCameraFx         = 0x204
	dwsgOffCameraFxExpFlags = 0x208
	dwsgOffCameraFxLock     = 0x20C
	dwsgOffCameraFxFlags    = 0x210
	dwsgOffCameraFxSensFl   = 0x238
	dwsgOffCameraFxSens     = 0x23C
	dwsgOffCameraFxCompFl   = 0x25C
	cameraFxFinBloc         = 0x260
	cameraFxFinGrade        = 0x3B0
)

// champsCameraFxGrade: the Color Grading fields as stored, by export key (the Library's names).
var champsCameraFxGrade = []atmosphereChamp{
	{"weight", 0x36C, 1}, {"exposure", 0x370, 1}, {"saturation", 0x374, 1}, {"contrast", 0x378, 1},
	{"contrastMidpoint", 0x37C, 1}, {"lift", 0x380, 3}, {"liftLuma", 0x38C, 1},
	{"gamma", 0x390, 3}, {"gammaLuma", 0x39C, 1}, {"gain", 0x3A0, 3}, {"gainLuma", 0x3AC, 1},
}

// champsCameraFx: the exposure floats, by export key (the same keys as `levelupExposure`).
var champsCameraFx = []atmosphereChamp{
	{"exposure", 0x214, 1}, {"maxChange", 0x218, 1}, {"blendSpeed", 0x21C, 1},
	{"min", 0x220, 1}, {"max", 0x224, 1}, {"targetLuminance", 0x228, 1},
	{"offset", 0x22C, 1}, {"skyOffset", 0x230, 1}, {"fluctuationRange", 0x234, 1},
}

// litCameraFxDwsg reads the Dynamic Camera FX exposure fields from the dwsg root block at offset a
// of raw; ok=false when the block is too short to hold them.
func litCameraFxDwsg(raw []byte, a int) (map[string]any, bool) {
	if a < 0 || a+cameraFxFinBloc+2 > len(raw) {
		return nil, false
	}
	out := litChamps(raw, a, champsCameraFx)
	flags := u16(raw, a+dwsgOffCameraFxFlags)
	out["overrideFlags"] = int(u16(raw, a+dwsgOffCameraFx))
	out["exposureOverrideFlags"] = u32(raw, a+dwsgOffCameraFxExpFlags)
	out["lock"] = finiProfondeur(f32(raw, a+dwsgOffCameraFxLock))
	out["flags"] = int(flags)
	out["autoTarget"] = flags&0x4 != 0
	out["sensitivityFlags"] = int(u16(raw, a+dwsgOffCameraFxSensFl))
	out["sensitivity"] = finiProfondeur(f32(raw, a+dwsgOffCameraFxSens))
	out["compensationFlags"] = int(u16(raw, a+dwsgOffCameraFxCompFl))
	if a+cameraFxFinGrade <= len(raw) {
		out["grade"] = litChamps(raw, a, champsCameraFxGrade)
		out["bloom"] = litBloomDwsg(raw, a)
	}
	return out, true
}

// dwsgBloomBlocs: the root offsets of the six bloom blocks' flag words (highlight, threshold,
// ambient, intensity, layers, tint); each block's first value follows 4 bytes later.
var dwsgBloomBlocs = [6]int{0x298, 0x2AC, 0x2BC, 0x2CC, 0x2DC, 0x2F4}

const dwsgOffBloomHighlightOffset = 0x2A8

// litBloomDwsg reads the dwsg Camera FX Bloom fields as stored (the caller checked the root holds
// cameraFxFinGrade bytes, past the tint's end at +0x304): each block's value(s) and flags, and the
// Highlight Offset the copier multiplies the highlight by.
func litBloomDwsg(raw []byte, a int) map[string]any {
	v := func(i, k int) float64 { return f32(raw, a+dwsgBloomBlocs[i]+4+4*k) }
	flags := make([]int, len(dwsgBloomBlocs))
	for i, o := range dwsgBloomBlocs {
		flags[i] = int(u16(raw, a+o))
	}
	return map[string]any{
		"highlight": v(0, 0), "highlightOffset": f32(raw, a+dwsgOffBloomHighlightOffset),
		"threshold": v(1, 0), "ambient": v(2, 0), "intensity": v(3, 0),
		"layers": []float64{v(4, 0), v(4, 1), v(4, 2)}, "tint": []float64{v(5, 0), v(5, 1), v(5, 2)},
		"blockFlags": flags,
	}
}
