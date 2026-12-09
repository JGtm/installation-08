// LOCAL-CHANGE (onyx): ported from infinite-library f1205bde, unchanged.
package library

// The lit particle generators' material (docs/research/grenade-theater.md, "Dynamo blast generator"):
// the effect generators (`efge`, beam.go) whose shader declares vecFieldScale, stoppedBehavior and
// particleLifetime (GeneratorLitParticles), a GPU particle template of its own, not the particle
// template of generator_particles.go: its fields have other names (emitRate, emitVelocity, emitVar,
// emitterSpread, initialCount, particleLifetime, size, sizeVar, instanceOverallScale), it moves its
// particles through a vector field (vecFieldMap) under global wind and gravity with collisions that
// stop them (stoppedBehavior, stopSpeedThreshold, stopBounceThreshold), and its pixel programs light
// them (metallic, roughness, nonMetalIor, a normal map, a reflection map). The Dynamo Grenade's
// blast chunks (efge dd02e9b2 generator 0, the Dynamo's detonation e44e60c3) draw with it, shader
// f45bd0ca (also on the Dynamo's two `eqip`, effects-gaps.md "generator shader f45bd0ca").
//
// LAYOUT — the generator's postprocess material constants are the shader's $Globals (900 bytes, the
// reflection of every f45bd0ca program), read by the names the shader declares, as the other
// templates': integers and booleans stored as integers, reals as floats, the GPU properties (the
// float4 fields the compute programs evaluate) as the shield's descriptors, colorProperty as a color
// property. The texture transforms are the float4 after their frame counts.

import "fmt"

// GeneratorLitParticles is the lit particle template (it declares vecFieldScale, stoppedBehavior and
// particleLifetime): LitParticleMaterial.
const GeneratorLitParticles = "litparticles"

// litParticleKey are the fields only the lit particle template declares; a shader declaring them all
// is of the lit particles kind (ShaderGeneratorKind).
var litParticleKey = []string{"vecFieldScale", "stoppedBehavior", "particleLifetime"}

// litParticleFields are the lit particle shaders' $Globals fields, by DXIL reflection name.
var litParticleFields = map[string]genField{
	"writeLightingIntensity": genInt, "useExposureOverride": genInt, "exposureAmount": genFloat1,
	"DepthFadeRange": genFloat1, "DepthFadeInvert": genInt,
	"nearFadeFalloffRange": genFloat2, "nearFadeFalloffReduction": genFloat1,
	"farFadeFalloffRange": genFloat2, "farFadeFalloffReduction": genFloat1,
	"lifetime": genFloat1, "enableDeterministicEmission": genInt, "emitLocation": genFloat3,
	"emissionRadius": genProperty, "emitterScaleFactor": genFloat3, "emitterSpread": genFloat1,
	"applyOrientToVel": genInt, "emitVelocity": genFloat3, "emitVar": genFloat1,
	"emitterVelocityInherit": genProperty, "initialCount": genInt, "max_count": genInt,
	"emitRate": genProperty, "particleLifetime": genFloat1, "particleLifetimeVar": genFloat1,
	"rotation": genProperty, "rotationVar": genFloat1, "rotationRate": genFloat2,
	"size": genProperty, "sizeVar": genFloat1, "instanceOverallScale": genProperty,
	"instanceScaleX": genProperty, "instanceScaleY": genProperty,
	"periodicBoundary": genInt, "fieldIsStationary": genInt, "vecFieldAnimRate": genFloat1,
	"vecFieldFrame": genProperty, "vecFieldScale": genProperty, "vecFieldMultiplier": genProperty,
	"vectorFieldPhase": genFloat3,
	"globalGravity": genInt, "gravityMultiplier": genProperty,
	"globalWind": genInt, "windMultiplier": genProperty, "windFriction": genProperty,
	"dynamicWind": genInt, "dynamicWindScale": genProperty, "airResistance": genProperty,
	"enableCollisions": genInt, "collisionBehavior": genInt, "stoppedBehavior": genInt,
	"collisionRange": genFloat1, "collisionOffset": genFloat1,
	"collisionBounce": genProperty, "collisionBounceForward": genProperty,
	"stopBounceThreshold": genInt, "stopSpeedThreshold": genFloat1,
	"billboardBasis": genInt, "tintInsteadOfReplace": genInt, "particleColorOverrideMode": genInt,
	"colorProperty": genColor, "alphaProperty": genProperty,
	"intensity": genFloat1, "tintColorOverrideMode": genInt, "tint": genFloat3, "opacity": genFloat1,
	"assignRandomTexture": genInt,
	"basemap_texture_textureIndex": genInt, "basemap_texture_frameCount": genInt, "basemap_texture_transform": genFloat4,
	"basemapUseRed": genInt, "basemapFrameIndex": genFloat1, "basemapAnimRate": genFloat1,
	"facingRatioThreshold": genFloat2,
	"alphaMap_texture_textureIndex": genInt, "alphaMap_texture_frameCount": genInt, "alphaMap_texture_transform": genFloat4,
	"alphaMapUseRed": genInt, "alphaMapFrameIndex": genFloat1, "alphaMapAnimRate": genFloat1,
	"normalmap_texture_textureIndex": genInt, "normalmap_texture_frameCount": genInt, "normalmap_texture_transform": genFloat4,
	"normalmapFrameIndex": genFloat1, "normalmapAnimRate": genFloat1, "normalmapStrength": genFloat1,
	"flipNormalMapY": genInt, "headFadeRange": genFloat2, "tailFadeRange": genFloat2,
	"metallic": genFloat1, "roughness": genFloat1, "nonMetalIor": genFloat1,
}

// litParticleTextures are the lit particle shaders' textures, by the field holding its index.
var litParticleTextures = map[string]string{
	"basemap_texture_textureIndex":        "baseMap",
	"alphaMap_texture_textureIndex":       "alphaMap",
	"normalmap_texture_textureIndex":      "normalMap",
	"vecFieldMap_texture_textureIndex":    "vecFieldMap",
	"reflection_map_texture_textureIndex": "reflectionMap",
}

// litParticleTraced are the lit particle shaders whose programs are traced; another shader of the
// template is not drawn.
var litParticleTraced = map[uint32]bool{0xf45bd0ca: true}

// IsLitParticleTemplate says whether a shader's declared parameters (Game.ShaderParameters) carry the
// lit particle template's own fields.
func IsLitParticleTemplate(declared map[uint32]int) bool {
	for _, name := range litParticleKey {
		if _, ok := declared[ShaderConstantHash(name)]; !ok {
			return false
		}
	}
	return true
}

// LitParticleMaterial is a lit particle generator's material: the $Globals fields its shader
// declares, by name, its GPU properties and color property, its function records and color table,
// and its textures by role.
type LitParticleMaterial struct {
	Ints       map[string]int32                   `json:"ints"`
	Floats     map[string][]float32               `json:"floats"`
	Properties map[string]GeneratorProperty       `json:"properties"`
	ColorProps map[string]*GeneratorColorProperty `json:"colorProperties"`
	Functions  []ShieldFunction                   `json:"functions"`
	Colors     [][3]float32                       `json:"colors"`
	// Textures are the `bitm` GlobalIDs by role (baseMap, alphaMap, normalMap, vecFieldMap,
	// reflectionMap).
	Textures map[string]uint32 `json:"-"`
	// Missing are the fields the shader does not declare, sorted.
	Missing []string `json:"missing,omitempty"`
}

// ReadLitParticleMaterial decodes generator g's material as a lit particle generator's, its fields
// found at the bytes its shader declares (declared, Game.ShaderParameters). A shader that is not the
// template, or whose programs are not traced (litParticleTraced), is an error.
func ReadLitParticleMaterial(g BeamGenerator, declared map[uint32]int) (*LitParticleMaterial, error) {
	if !IsLitParticleTemplate(declared) {
		return nil, fmt.Errorf("library: generator %08x: shader %08x is not the lit particle template", g.Name, g.Shader)
	}
	if !litParticleTraced[g.Shader] {
		return nil, fmt.Errorf("library: lit particle generator %08x: shader %08x's programs are not traced", g.Name, g.Shader)
	}
	f, err := readGeneratorFields(g, declared, litParticleFields, litParticleTextures)
	if err != nil {
		return nil, err
	}
	return &LitParticleMaterial{Ints: f.ints, Floats: f.floats, Properties: f.props, ColorProps: f.colors,
		Functions: f.functions, Colors: f.table, Textures: f.textures, Missing: f.missing}, nil
}

// LitParticleMaterialOf reads generator g's material as a lit particle generator's from its shader's
// declared parameters.
func (gm *Game) LitParticleMaterialOf(g BeamGenerator) (*LitParticleMaterial, error) {
	declared, err := gm.ShaderParameters(g.Shader)
	if err != nil {
		return nil, err
	}
	return ReadLitParticleMaterial(g, declared)
}
