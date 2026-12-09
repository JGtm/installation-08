package library

// LOCAL-CHANGE (infinite-theater-3d, onyx): ported from infinite-library 795d7b6 for the GPU particle
// generators (generator_particles.go): the shield generator material reader and IsShieldShader. The
// biped ShieldOverlay (its type, ShieldOverlay and shieldGenerators) is left out: it needs readers
// I08 has not ported (region damage generators, biped shield effects, color modulation), and I08
// reads the shield in internal/weapons/shield_hit.go.

// The shield overlay (docs/SOLVED.md "Shield overlay"): a biped's energy shield drawn as a second
// pass of the biped's own meshes by an effect generator (`efge`) whose material shader is the
// engine's shield generator. Two of them play on the Spartan: the hit flare (the model's region
// damage generator, `efge 70e04608`, shield_effects.go) and the recharge sweep (`efge 673edb15`,
// a part of the biped's recharge effect `effe 12ee4054`). Both use the shader `shdv a1a016e3`,
// whose root flags carry "is_shield_generator" (bit 12) and whose groups for entry point 7 pair a
// vertex program per mesh vertex type (1, 2, 0x17, 0x1a) with one pixel program, `shbc f863791a`.
//
// LAYOUT — the generator's postprocess material constants are that shader's $Globals (448 bytes,
// 28 registers; field names and offsets from the DXIL reflection of `f863791a`, DXC listing under
// %TEMP%\infinite-library-dxc\shield\): the integer fields (override modes, blend mode, flags) are
// stored as integers, the reals as floats, and the 13 GPU properties (four colors, nine scalars) as
// float4 descriptors the generator's compute program (`shbc 2ed1d211`, entry point 0) evaluates
// once per frame into the generator's state:
//
//	descriptor (x, y, z, w), each converted float -> uint before its bits are tested:
//	  y bit 21 set: a constant, its value x (a color: the color table's entry w & 7)
//	  else a function: input (w >> 17) & 31, first record (z >> 17) & 31; y & 31 names a second
//	  function blended in by a second input (not evaluated here), z & 3 adds (1) or multiplies (2)
//	  the result by the input (z >> 2) & 31; a color function maps its scalar onto the color table
//	  from entry w & 7 to entry (w >> 3) & 7
//
// The postprocess alternate constants are that compute program's cbPropertiesConstants: register 0
// x the color table's offset C (a uint), function records of four registers from register 1
// (type, domain max, range min, range max), (flags, exclusion min, exclusion max, -), then two
// registers of coefficients, and the color table at registers C+1 onward (rgb each).
//
// The inputs (the compute program's, by index): recentDamage, currentDamage, their sum weighted by
// recentDamageIntensity and currentDamageIntensity, shieldVitality, the view's GameTime, impactTime
// x inverseHitTime, systemAge, effectScaleA, effectScaleB.

import (
	"fmt"
	"math"
)

// Layout of the shield generator's $Globals (see the header), in bytes.
const (
	shieldGlobalsSize = 448

	shieldOffTint            = 12
	shieldOffEdgeMode        = 16
	shieldOffEdgeColor       = 32
	shieldOffCenterMode      = 48
	shieldOffCenterColor     = 64
	shieldOffPlasmaEdgeMode  = 80
	shieldOffPlasmaEdgeColor = 96
	shieldOffHitMode         = 112
	shieldOffImpactColor     = 128
	shieldOffEdgeIntensity   = 144
	shieldOffCenterIntensity = 160
	shieldOffPlasmaEdgeInt   = 176
	shieldOffFlatIntensity   = 192
	shieldOffExtrusion       = 208
	shieldOffOscillation     = 224
	shieldOffHitIntensity    = 240
	shieldOffHitRadius       = 256
	shieldOffDesaturation    = 272
	shieldOffInverseHitTime  = 288
	shieldOffRecentDamage    = 292
	shieldOffCurrentDamage   = 296
	shieldOffEdgeOuter       = 300
	shieldOffEdgeCenter      = 304
	shieldOffEdgeInner       = 308
	shieldOffEdgeScaleOuter  = 312
	shieldOffEdgeScaleInner  = 316
	shieldOffFlatMode        = 320
	shieldOffFlatColor       = 324
	shieldOffNoiseBlend      = 336
	shieldOffPlasma0Int      = 340
	shieldOffPlasma0Sharp    = 344
	shieldOffNoise1Index     = 348 // the texture registers: where a postprocess texture binds
	shieldOffNoise1UScale    = 356
	shieldOffNoise1VScale    = 360
	shieldOffPlasma1Int      = 364
	shieldOffPlasma1Sharp    = 368
	shieldOffNoise2Index     = 372
	shieldOffNoise2UScale    = 380
	shieldOffNoise2VScale    = 384
	shieldOffTileScale       = 388
	shieldOffScrollSpeed     = 392
	shieldOffEdgeSharpness   = 396
	shieldOffCenterSharpness = 400
	shieldOffPlasmaOuter     = 404
	shieldOffPlasmaCenter    = 408
	shieldOffPlasmaInner     = 412
	shieldOffPlasmaScaleIn   = 416
	shieldOffPlasmaScaleOut  = 420
	shieldOffOscTexScale     = 424
	shieldOffOscScroll       = 428
	shieldOffUseHitBlob      = 432
	shieldOffHitBlobIndex    = 436
	shieldOffExposure        = 444

	// Descriptor bits (see the header).
	shieldPropConstant = 1 << 21
	shieldPropShift    = 17
	shieldPropIndex    = 31

	// cbPropertiesConstants: four registers per function record, from register 1.
	shieldRecordRegisters = 4

	// The shader's root flag "is_shield_generator" (shdv root +0x10, bit 12).
	shdvOffFlags          = 0x10
	shdvFlagShieldGenerat = 1 << 12
)

// ShieldInputs names the inputs of the generator's properties, by index (see the header).
var ShieldInputs = []string{"recentDamage", "currentDamage", "damage", "shieldVitality", "gameTime",
	"impactTime", "systemAge", "effectScaleA", "effectScaleB"}

// ShieldProperty is one scalar GPU property: a constant, or a function of one input.
type ShieldProperty struct {
	Constant *float32 `json:"constant,omitempty"`
	Input    int      `json:"input"`
	Function int      `json:"function"`
	// Blend: a second function blended in by a second input (y & 31, 0 none): not evaluated.
	Blend int `json:"blend,omitempty"`
	// Combine: 1 adds, 2 multiplies the input CombineInput into the value.
	Combine      int `json:"combine,omitempty"`
	CombineInput int `json:"combineInput,omitempty"`
}

// ShieldColorProperty is one color GPU property: a constant entry of the color table (From), or a
// function of one input mapped onto the table from entry From to entry To.
type ShieldColorProperty struct {
	ShieldProperty
	From int `json:"from"`
	To   int `json:"to"`
}

// ShieldFunction is one function record of cbPropertiesConstants: its type, domain end and range,
// flags (4 saturate, 8 exclusion band) and band, and its eight coefficients (two registers).
type ShieldFunction struct {
	Type         int        `json:"type"`
	DomainMax    float32    `json:"domainMax"`
	RangeMin     float32    `json:"rangeMin"`
	RangeMax     float32    `json:"rangeMax"`
	Flags        int        `json:"flags"`
	ExclusionMin float32    `json:"exclusionMin"`
	ExclusionMax float32    `json:"exclusionMax"`
	Coefs        [8]float32 `json:"coefs"`
}

// ShieldGenerator is a shield generator's material: the shield shader's parameters by their
// $Globals names, its GPU properties, its functions and color table, and its three textures.
type ShieldGenerator struct {
	Generator   uint32 `json:"-"`
	Shader      uint32 `json:"-"`
	AlphaBlend  int    `json:"alphaBlend"`
	DoubleSided bool   `json:"doubleSided"`

	TintInsteadOfReplace bool `json:"tintInsteadOfReplace"`
	// The override modes: 0 the property's own color, 1 to 4 the engine's override colors.
	EdgeColorMode         int `json:"edgeColorMode"`
	PlasmaCenterColorMode int `json:"plasmaCenterColorMode"`
	PlasmaEdgeColorMode   int `json:"plasmaEdgeColorMode"`
	HitColorMode          int `json:"hitColorMode"`
	FlatColorMode         int `json:"flatColorMode"`

	EdgeGlowColor   ShieldColorProperty `json:"edgeGlowColor"`
	PlasmaColor     ShieldColorProperty `json:"plasmaColor"`
	PlasmaEdgeColor ShieldColorProperty `json:"plasmaEdgeColor"`
	ImpactColor     ShieldColorProperty `json:"impactColor"`

	EdgeGlowIntensity         ShieldProperty `json:"edgeGlowIntensity"`
	PlasmaCenterIntensity     ShieldProperty `json:"plasmaCenterIntensity"`
	PlasmaEdgeIntensity       ShieldProperty `json:"plasmaEdgeIntensity"`
	FlatColorIntensity        ShieldProperty `json:"flatColorIntensity"`
	ExtrusionDistance         ShieldProperty `json:"extrusionDistance"`
	OscillationAmplitude      ShieldProperty `json:"oscillationAmplitude"`
	HitIntensity              ShieldProperty `json:"hitIntensity"`
	HitRadius                 ShieldProperty `json:"hitRadius"`
	ColorOverrideDesaturation ShieldProperty `json:"colorOverrideDesaturation"`

	InverseHitTime         float32 `json:"inverseHitTime"`
	RecentDamageIntensity  float32 `json:"recentDamageIntensity"`
	CurrentDamageIntensity float32 `json:"currentDamageIntensity"`

	EdgeOuterFadeRadius   float32    `json:"edgeOuterFadeRadius"`
	EdgeInnerFadeRadius   float32    `json:"edgeInnerFadeRadius"`
	EdgeScaleOuter        float32    `json:"edgeScaleOuter"`
	EdgeScaleInner        float32    `json:"edgeScaleInner"`
	FlatColor             [3]float32 `json:"flatColor"`
	NoiseBlendMode        int        `json:"noiseBlendMode"`
	Plasma0Intensity      float32    `json:"plasma0Intensity"`
	Plasma0Sharpness      float32    `json:"plasma0Sharpness"`
	Noise1UScale          float32    `json:"noise1UScale"`
	Noise1VScale          float32    `json:"noise1VScale"`
	Plasma1Intensity      float32    `json:"plasma1Intensity"`
	Plasma1Sharpness      float32    `json:"plasma1Sharpness"`
	Noise2UScale          float32    `json:"noise2UScale"`
	Noise2VScale          float32    `json:"noise2VScale"`
	PlasmaTileScale       float32    `json:"plasmaTileScale"`
	PlasmaScrollSpeed     float32    `json:"plasmaScrollSpeed"`
	PlasmaEdgeSharpness   float32    `json:"plasmaEdgeSharpness"`
	PlasmaCenterSharpness float32    `json:"plasmaCenterSharpness"`
	PlasmaOuterFadeRadius float32    `json:"plasmaOuterFadeRadius"`
	PlasmaInnerFadeRadius float32    `json:"plasmaInnerFadeRadius"`
	PlasmaEdgeScaleInner  float32    `json:"plasmaEdgeScaleInner"`
	PlasmaEdgeScaleOuter  float32    `json:"plasmaEdgeScaleOuter"`
	OscillationTexScale   float32    `json:"oscillationTextureScale"`
	OscillationScroll     float32    `json:"oscillationScrollSpeed"`
	UseHitBlob            bool       `json:"useHitBlob"`
	ExposureAmount        float32    `json:"exposureAmount"`

	// The textures (`bitm` GlobalIDs, 0 none), by the shader texture their register binds.
	Noise1  uint32 `json:"-"`
	Noise2  uint32 `json:"-"`
	HitBlob uint32 `json:"-"`

	Functions []ShieldFunction `json:"functions"`
	Colors    [][3]float32     `json:"colors"`
}

// shieldGenFlagDoubleSided is the generator's "Double sided" flag (bit 1).
const shieldGenFlagDoubleSided = 1 << 1

// ReadShieldGenerator decodes generator g (a BeamSystem generator, beam.go) as a shield generator:
// its material constants must be the shield shader's 448-byte $Globals.
func ReadShieldGenerator(g BeamGenerator) (*ShieldGenerator, error) {
	if len(g.Constants)*beamConstSize != shieldGlobalsSize {
		return nil, fmt.Errorf("library: shield generator: %d material constant registers, %d expected",
			len(g.Constants), shieldGlobalsSize/beamConstSize)
	}
	c := make([]float32, 0, shieldGlobalsSize/4)
	for _, r := range g.Constants {
		c = append(c, r[:]...)
	}
	f := func(off int) float32 { return c[off/4] }
	i := func(off int) int { return int(int32(math.Float32bits(c[off/4]))) }
	prop := func(off int) ShieldProperty { return shieldProperty(c[off/4 : off/4+4]) }
	color := func(off int) ShieldColorProperty {
		d := c[off/4 : off/4+4]
		w := toUint(d[3])
		return ShieldColorProperty{ShieldProperty: shieldProperty(d), From: int(w & 7), To: int(w >> 3 & 7)}
	}
	out := &ShieldGenerator{Shader: g.Shader, AlphaBlend: g.AlphaBlend, DoubleSided: g.Flags&shieldGenFlagDoubleSided != 0,
		TintInsteadOfReplace: i(shieldOffTint) != 0,
		EdgeColorMode:        i(shieldOffEdgeMode), PlasmaCenterColorMode: i(shieldOffCenterMode),
		PlasmaEdgeColorMode: i(shieldOffPlasmaEdgeMode), HitColorMode: i(shieldOffHitMode), FlatColorMode: i(shieldOffFlatMode),
		EdgeGlowColor: color(shieldOffEdgeColor), PlasmaColor: color(shieldOffCenterColor),
		PlasmaEdgeColor: color(shieldOffPlasmaEdgeColor), ImpactColor: color(shieldOffImpactColor),
		EdgeGlowIntensity: prop(shieldOffEdgeIntensity), PlasmaCenterIntensity: prop(shieldOffCenterIntensity),
		PlasmaEdgeIntensity: prop(shieldOffPlasmaEdgeInt), FlatColorIntensity: prop(shieldOffFlatIntensity),
		ExtrusionDistance: prop(shieldOffExtrusion), OscillationAmplitude: prop(shieldOffOscillation),
		HitIntensity: prop(shieldOffHitIntensity), HitRadius: prop(shieldOffHitRadius),
		ColorOverrideDesaturation: prop(shieldOffDesaturation),
		InverseHitTime:            f(shieldOffInverseHitTime), RecentDamageIntensity: f(shieldOffRecentDamage),
		CurrentDamageIntensity: f(shieldOffCurrentDamage),
		EdgeOuterFadeRadius:    f(shieldOffEdgeOuter), EdgeInnerFadeRadius: f(shieldOffEdgeInner),
		EdgeScaleOuter: f(shieldOffEdgeScaleOuter), EdgeScaleInner: f(shieldOffEdgeScaleInner),
		FlatColor:        [3]float32{f(shieldOffFlatColor), f(shieldOffFlatColor + 4), f(shieldOffFlatColor + 8)},
		NoiseBlendMode:   i(shieldOffNoiseBlend),
		Plasma0Intensity: f(shieldOffPlasma0Int), Plasma0Sharpness: f(shieldOffPlasma0Sharp),
		Noise1UScale: f(shieldOffNoise1UScale), Noise1VScale: f(shieldOffNoise1VScale),
		Plasma1Intensity: f(shieldOffPlasma1Int), Plasma1Sharpness: f(shieldOffPlasma1Sharp),
		Noise2UScale: f(shieldOffNoise2UScale), Noise2VScale: f(shieldOffNoise2VScale),
		PlasmaTileScale: f(shieldOffTileScale), PlasmaScrollSpeed: f(shieldOffScrollSpeed),
		PlasmaEdgeSharpness: f(shieldOffEdgeSharpness), PlasmaCenterSharpness: f(shieldOffCenterSharpness),
		PlasmaOuterFadeRadius: f(shieldOffPlasmaOuter), PlasmaInnerFadeRadius: f(shieldOffPlasmaInner),
		PlasmaEdgeScaleInner: f(shieldOffPlasmaScaleIn), PlasmaEdgeScaleOuter: f(shieldOffPlasmaScaleOut),
		OscillationTexScale: f(shieldOffOscTexScale), OscillationScroll: f(shieldOffOscScroll),
		UseHitBlob: i(shieldOffUseHitBlob) != 0, ExposureAmount: f(shieldOffExposure),
		Functions: []ShieldFunction{}, Colors: [][3]float32{},
	}
	for k, reg := range g.TextureRegisters {
		if k >= len(g.Textures) {
			break
		}
		switch reg {
		case shieldOffNoise1Index:
			out.Noise1 = g.Textures[k]
		case shieldOffNoise2Index:
			out.Noise2 = g.Textures[k]
		case shieldOffHitBlobIndex:
			out.HitBlob = g.Textures[k]
		}
	}
	if err := out.readProperties(g.AlternateConsts); err != nil {
		return nil, err
	}
	return out, nil
}

// shieldProperty decodes a GPU property descriptor (x, y, z, w), each converted to an unsigned
// integer as the compute program converts it.
func shieldProperty(d []float32) ShieldProperty {
	y, z, w := toUint(d[1]), toUint(d[2]), toUint(d[3])
	if y&shieldPropConstant != 0 {
		v := d[0]
		return ShieldProperty{Constant: &v}
	}
	p := ShieldProperty{Input: int(w >> shieldPropShift & shieldPropIndex), Function: int(z >> shieldPropShift & shieldPropIndex),
		Blend: int(y & shieldPropIndex), Combine: int(z & 3)}
	if p.Combine != 0 {
		p.CombineInput = int(z >> 2 & shieldPropIndex)
	}
	return p
}

// toUint converts a descriptor word as the compute program's fptoui does (0 below 0).
func toUint(v float32) uint32 {
	if !(v > 0) {
		return 0
	}
	if v >= math.MaxUint32 {
		return math.MaxUint32
	}
	return uint32(v)
}

// readProperties reads the function records and the color table of cbPropertiesConstants `regs`.
func (g *ShieldGenerator) readProperties(regs []BeamConstantRegister) error {
	if len(regs) == 0 {
		return nil
	}
	off := int(math.Float32bits(regs[0][0]))
	if off < 0 || off+1 > len(regs) || off%shieldRecordRegisters != 0 {
		return fmt.Errorf("library: shield generator: color table at register %d of %d", off+1, len(regs))
	}
	for r := 1; r+shieldRecordRegisters-1 <= off; r += shieldRecordRegisters {
		a, b, c0, c1 := regs[r], regs[r+1], regs[r+2], regs[r+3]
		fn := ShieldFunction{Type: int(a[0]), DomainMax: a[1], RangeMin: a[2], RangeMax: a[3],
			Flags: int(b[0]), ExclusionMin: b[1], ExclusionMax: b[2]}
		copy(fn.Coefs[:4], c0[:])
		copy(fn.Coefs[4:], c1[:])
		g.Functions = append(g.Functions, fn)
	}
	for r := off + 1; r < len(regs); r++ {
		g.Colors = append(g.Colors, [3]float32{regs[r][0], regs[r][1], regs[r][2]})
	}
	return nil
}

// IsShieldShader says whether the decompressed `shdv` tag carries the root flag
// "is_shield_generator".
func IsShieldShader(tag []byte) (bool, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return false, err
	}
	r, err := n.root()
	if err != nil {
		return false, err
	}
	b := n.bytes(r)
	if len(b) < shdvOffFlags+4 {
		return false, fmt.Errorf("shader root of %d bytes", len(b))
	}
	return u32(b, shdvOffFlags)&shdvFlagShieldGenerat != 0, nil
}
