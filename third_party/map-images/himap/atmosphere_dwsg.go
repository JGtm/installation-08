// Package himap — atmosphere_dwsg.go: a level's sky atmosphere and its scattering fog, read from
// the root block of its `dwsg`.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.
//
// SOURCE: infinite-library docs/research/dwsg-sky-atmosphere.md, last section (2026-11-30, field
// names from Z-15 dwsg.xml; each block opens on a 0x7FFFFF mask, 23 bits for Z-15's 23 fields, and
// ends on 0xBCBC padding, CONFIRMED); their consumers in this repo's
// docs/research/bruneton-atmosphere.md (the precompute's CPU fill reads Wavelength Variance,
// Atmosphere Density and Ozone; the composite's Bruneton term reads the scattering fog and the
// tints). Offsets are relative to the dwsg root block brouillard.go already locates.
//
// "Dynamic Atmosphere", mask +0x14C:
//
//	+0x150 Sun Light Color (3)   +0x15C Wavelength Variance (3)   +0x168 Sun Disk Size
//	+0x16C Atmosphere Density    +0x170 Aerosol Density   +0x174 Ozone Contribution
//	+0x178 Camera Height         +0x17C Rayleigh Scale    +0x180 Mie Scale
//	+0x184/+0x188 Rayleigh Multiplied Tint strength / color (3)
//	+0x194/+0x198 Rayleigh Additive Tint   +0x1A4/+0x1A8 Mie Multiplied Tint
//	+0x1B4/+0x1B8 Mie Additive Tint        +0x1C4 Atmospheric Scattering Alpha
//	+0x1C8 Falloff Min Alpha   +0x1CC/+0x1D0 Falloff Start/End   +0x1D4 Auto Exposure Scalar
//	+0x1D8 Falloff Direction (3)
//
// "Atmospheric Scattering Fog" (in Dynamic Fog), mask +0x780:
//
//	+0x784 Fog Extinction Offset   +0x788 Fog Extinction Fade Distance
//	+0x78C Fog Mie Extinction Fade Distance   +0x790 Fog Depth Scale
//	+0x794 Bruneton Fog Intensity  +0x798 Old Height Fog Intensity
//	+0x79C/+0x7A0 Fog Falloff Start/End   +0x7A4/+0x7A8 Fog Sky Falloff Start/End
//	+0x7AC/+0x7B0 Bruneton Falloff Start/End Up   +0x7B4/+0x7B8 Start/End Down
//	+0x7BC Bruneton Falloff Power  +0x7C0 Sky Contribution  +0x7C4 Rayleigh Strength
//	+0x7C8 Mie Strength  +0x7CC Inscattering Strength  +0x7D0 Fake Inscattering Intensity
//	+0x7D4 Fake Inscattering Distance  +0x7D8 Fake Inscattering Extinction
//	+0x7DC Fake Inscattering Color (3)
//
// Plus `nebulaIntensity` in the atmosphere block, from the Dynamic Vista record (nebuleuseVista).
//
// Values are taken as stored; a non-finite one goes out as 0 (finiProfondeur).
package himap

// atmosphereChamp: one exported field, its key, offset and width (1 or 3 floats).
type atmosphereChamp struct {
	cle string
	off int
	n   int
}

var (
	champsAtmosphere = []atmosphereChamp{
		{"sunLightColor", 0x150, 3}, {"wavelengthVariance", 0x15C, 3}, {"sunDiskSize", 0x168, 1},
		{"atmosphereDensity", 0x16C, 1}, {"aerosolDensity", 0x170, 1}, {"ozone", 0x174, 1},
		{"cameraHeight", 0x178, 1}, {"rayleighScale", 0x17C, 1}, {"mieScale", 0x180, 1},
		{"rayleighMultTintStrength", 0x184, 1}, {"rayleighMultTint", 0x188, 3},
		{"rayleighAddTintStrength", 0x194, 1}, {"rayleighAddTint", 0x198, 3},
		{"mieMultTintStrength", 0x1A4, 1}, {"mieMultTint", 0x1A8, 3},
		{"mieAddTintStrength", 0x1B4, 1}, {"mieAddTint", 0x1B8, 3},
		{"scatteringAlpha", 0x1C4, 1}, {"falloffMinAlpha", 0x1C8, 1}, {"falloffStart", 0x1CC, 1},
		{"falloffEnd", 0x1D0, 1}, {"autoExposureScalar", 0x1D4, 1}, {"falloffDirection", 0x1D8, 3},
	}
	champsBrouillardDiffusion = []atmosphereChamp{
		{"extinctionOffset", 0x784, 1}, {"extinctionFadeDistance", 0x788, 1},
		{"mieExtinctionFadeDistance", 0x78C, 1}, {"depthScale", 0x790, 1},
		{"brunetonIntensity", 0x794, 1}, {"oldHeightIntensity", 0x798, 1},
		{"falloffStart", 0x79C, 1}, {"falloffEnd", 0x7A0, 1},
		{"skyFalloffStart", 0x7A4, 1}, {"skyFalloffEnd", 0x7A8, 1},
		{"brunetonFalloffStartUp", 0x7AC, 1}, {"brunetonFalloffEndUp", 0x7B0, 1},
		{"brunetonFalloffStartDown", 0x7B4, 1}, {"brunetonFalloffEndDown", 0x7B8, 1},
		{"brunetonFalloffPower", 0x7BC, 1}, {"skyContribution", 0x7C0, 1},
		{"rayleighStrength", 0x7C4, 1}, {"mieStrength", 0x7C8, 1},
		{"inscatteringStrength", 0x7CC, 1}, {"fakeInscatteringIntensity", 0x7D0, 1},
		{"fakeInscatteringDistance", 0x7D4, 1}, {"fakeInscatteringExtinction", 0x7D8, 1},
		{"fakeInscatteringColor", 0x7DC, 3},
	}
)

// atmosphereFinBloc: the end of the last field read (fake inscattering color), relative to the root.
const atmosphereFinBloc = 0x7E8

// AtmosphereDwsg: the two blocks as read, by their export keys.
type AtmosphereDwsg struct {
	Atmosphere, BrouillardDiffusion map[string]any
}

func litChamps(raw []byte, a int, champs []atmosphereChamp) map[string]any {
	out := make(map[string]any, len(champs))
	for _, c := range champs {
		if c.n == 1 {
			out[c.cle] = finiProfondeur(f32(raw, a+c.off))
			continue
		}
		v := make([]float64, c.n)
		for k := range v {
			v[k] = finiProfondeur(f32(raw, a+c.off+4*k))
		}
		out[c.cle] = v
	}
	return out
}

// litAtmosphereDwsg reads both blocks from the dwsg root block at offset a of raw; ok=false when the
// block is too short to hold them.
func litAtmosphereDwsg(raw []byte, a int) (AtmosphereDwsg, bool) {
	if a < 0 || a+atmosphereFinBloc > len(raw) {
		return AtmosphereDwsg{}, false
	}
	out := AtmosphereDwsg{Atmosphere: litChamps(raw, a, champsAtmosphere), BrouillardDiffusion: litChamps(raw, a, champsBrouillardDiffusion)}
	if n, ok := nebuleuseVista(raw, a); ok {
		out.Atmosphere["nebulaIntensity"] = n
	}
	return out, true
}

// The Dynamic Vista record (Library himap/vista.go, decode/dwsg-nebula 806fd092, CONFIRMED by
// new-decoder-manager on Outlook's dwsg f2abcd63): a u16 flags word at root +0x180c, the constant
// 0x00ff on every installed dwsg (the anchor checked here), then Color Map Tint (3 floats) at
// +0x1810, Star Intensity +0x181c, Nebula Intensity +0x1820, Emissive Intensity +0x1824.
// pvDwsVista.NebulaIntensity (cbPerView 3176) is taken to be this value as stored: that the
// per-view fill copies it unchanged is INFERRED.
const (
	dwsgOffVista              = 0x180c
	dwsgOffVistaNebula        = 0x1820
	dwsgVistaDrapeauxAttendus = 0x00ff
)

// nebuleuseVista reads Nebula Intensity from the dwsg root at offset a; ok=false when the root is
// too short or the flags anchor does not hold.
func nebuleuseVista(raw []byte, a int) (float64, bool) {
	if a < 0 || a+dwsgOffVistaNebula+4 > len(raw) || u16(raw, a+dwsgOffVista) != dwsgVistaDrapeauxAttendus {
		return 0, false
	}
	return finiProfondeur(f32(raw, a+dwsgOffVistaNebula)), true
}
