// LOCAL-CHANGE: Port shared generator field reader and trail detection from infinite-library deffff1.
package library

// The GPU particle generators (docs/SOLVED.md "Effect generators drawn"): the effect generators
// (`efge`, beam.go) whose material shader is the engine's GPU particle template, the generator kind
// behind most impact, detonation and weapon generator parts. The template's programs (DXC listings
// under %TEMP%\infinite-library-dxc\generators\programs\, entry points by shader group): entry 0
// the initial burst, entry 1 the continuous emission, entries 2 and 5 the per-particle initial
// state, entry 6 the update (one thread per particle), entry 7 the forward vertex and pixel
// programs of a camera-facing sprite quad (topology 4, four vertices an instance).
//
// LAYOUT — the generator's postprocess material constants are the shader's $Globals. Unlike the
// shield and beam shaders, the template's shaders do not share one layout: each variant adds or
// drops fields (an alpha map, a palette, a normal map, translucence, a noise field), so the bytes
// move between shaders. Each field is found by name in the parameters the shader declares
// (Game.ShaderParameters: StringID of the lowercased name -> $Globals byte), the names and types
// being those of the DXIL reflection ($Globals of the update program, b0475d60 for shdv 2bdcc198):
// integers and booleans stored as integers, reals as floats, and the GPU properties as float4
// descriptors decoded as the shield's (shield_overlay.go header), plus a second function blended
// in: y & 31 names it, (y >> 5) & 31 the input that blends it (the update listing of d4423cf1,
// line 5227: rangeMin + (rangeMax - rangeMin) x lerp(f_z, f_y, input), the range of the first
// function z). The postprocess alternate constants are cbPropertiesConstants: the function records
// and the color table, laid out as the shield's.

import (
	"fmt"
	"math"
	"sort"
)

// The generator kinds the object view tells apart (GeneratorKind).
const (
	GeneratorBeam      = "beam"
	GeneratorShield    = "shield"
	GeneratorParticles = "particles"
	// GeneratorTrail is the trail template (it declares trailPrimitiveShape): segments laid down
	// as the emitter travels (docs/SOLVED.md "Trail generators"; its material TrailMaterial).
	GeneratorTrail = "trail"
)

// genField is how a template field is stored: an integer (or boolean), n floats, or a GPU property.
type genField int

const (
	genInt genField = iota
	genFloat1
	genFloat2
	genFloat3
	genFloat4
	genProperty
	genColor
)

// particleTemplateFields are the template's $Globals fields the page reads, by DXIL reflection name
// (header). A shader that does not declare one leaves it out (the page reads 0 or false for it).
var particleTemplateFields = map[string]genField{
	"useExposureOverride": genInt, "exposureAmount": genFloat1,
	"billboardType": genInt, "billboardInLocalSpace": genInt, "assignRandomTexture": genInt,
	"tintInsteadOfReplace": genInt, "particleIntensity": genProperty, "tintColorOverrideMode": genInt,
	"particleTint": genFloat3, "particleOpacity": genFloat1, "particleColorOverrideMode": genInt,
	"colorProperty": genColor, "alphaProperty": genProperty,
	"baseMap_texture_textureIndex": genInt, "baseMap_texture_frameCount": genInt,
	"baseMap_texture_transform": genFloat4, "baseMapRotation": genInt, "baseMapSingleChannelColor": genInt,
	"baseMapFrameIndexProperty": genProperty, "baseMapAnimRate": genFloat1,
	"alphaMap_texture_textureIndex": genInt, "alphaMap_texture_frameCount": genInt,
	"alphaMap_texture_transform": genFloat4, "alphaMapRotation": genInt, "alphaMapFrameIndexInput": genProperty,
	"alphaMapAnimRate": genFloat1, "alphaMapUseRedChannel": genInt,
	"paletteMap_texture_textureIndex": genInt, "paletteMap_texture_frameCount": genInt,
	"paletteMapFrameIndexInput": genFloat1, "paletteMapAnimRate": genFloat1,
	"inputMetallic":  genFloat1, // the lit variants' albedo x (1 - inputMetallic) (ae28c478 line 711)
	"DepthFadeRange": genFloat1, "DepthFadeInvert": genInt,
	"nearFadeFalloffRange": genFloat2, "nearFadeFalloffReduction": genFloat1,
	"farFadeFalloffRange": genFloat2, "farFadeFalloffReduction": genFloat1,
	"emitterShape": genInt, "fixedRandomSeed": genInt, "emitInsideShape": genInt,
	"emitterScaleFactor": genFloat3, "emitterAngularSpread": genFloat1, "useEmissionVelocity": genInt,
	"initialVelocity": genFloat3, "initialVelocityVariance": genFloat3,
	"emissionVelocityScaleProperty": genProperty, "maxParticleVelocityMagnitude": genFloat1,
	"emitterVelocityInherit": genProperty, "initialParticleCount": genInt, "max_count": genInt,
	"emissionRate": genProperty, "emissionRadius": genProperty,
	"lifetime": genFloat1, "lifetimeVariance": genFloat1, "initialSize": genFloat1, "initialSizeVariance": genFloat1,
	"overallInstanceScale": genProperty, "overallInstanceScale2": genProperty,
	"instanceScaleX": genProperty, "instanceScaleY": genProperty,
	"initialParticleRotation": genProperty, "particleRotationRate": genFloat2,
	"globalVelocityScale": genFloat1, "localSpaceSimulation": genInt,
	"simulateGravity": genInt, "gravityMultiplier": genProperty,
	"simulateAirResistance": genInt, "airResistance": genFloat1,
	"simulateGlobalWind": genInt, "globalWindScale": genFloat1, "globalWindFriction": genFloat1,
	"simulateDynamicWind": genInt, "enablePhysicsCollision": genInt,
	// LOCAL-CHANGE (onyx): noiseFieldSeed is an int (shdv 40495cc7 $Globals +560 holds 16; read as
	// a float it printed 2.2e-44; infinite-library shield-break.md 2.3).
	"noiseFieldScale": genFloat1, "noiseFieldRadius": genFloat1, "noiseFieldSeed": genInt,
	"noiseStrengthMultiplier": genProperty,
	// LOCAL-CHANGE (onyx, infinite-library 3d93723 grenade-fireflies.md): the collision response
	// (39.w: 1 kill after the bounce limit, 2 clamp/stick, else bounce), its attempts (41.x) and
	// its restitution (41.y).
	"collisionBehavior": genInt, "collisionBounceLimit": genInt, "collisionBounce": genFloat1,
	// LOCAL-CHANGE (onyx): the rest of the response, named by d4423cf1's $Globals and read by its
	// collision block (lines 13398-13760): the stop kill (40.x), the spawn grace (40.y), the hit's
	// depth tolerance (40.z), the skin off the surface (40.w) and the horizontal share of the
	// bounce (41.z).
	"killInstanceWhenStopped": genInt, "collisionTimeDelay": genFloat1, "collisionRadius": genFloat1,
	"collisionOffset": genFloat1, "collisionBounceForward": genFloat1,
}

// particleTemplateCore are the fields every shader of the template declares: a generator whose
// shader declares them all is of the particles kind.
var particleTemplateCore = []string{"emitterShape", "billboardType", "lifetime", "max_count", "colorProperty",
	"alphaProperty", "emissionRadius", "baseMap_texture_textureIndex"}

// particleGeneratorTextures are the template's textures, by the field holding its index.
var particleGeneratorTextures = map[string]string{
	"baseMap_texture_textureIndex":    "baseMap",
	"alphaMap_texture_textureIndex":   "alphaMap",
	"paletteMap_texture_textureIndex": "paletteMap",
}

// GeneratorProperty is one scalar GPU property of a particle generator: the shield's descriptor
// with the blended second function's input.
type GeneratorProperty struct {
	ShieldProperty
	BlendInput int `json:"blendInput,omitempty"`
}

// GeneratorColorProperty is the color GPU property of a particle generator.
type GeneratorColorProperty struct {
	GeneratorProperty
	From int `json:"from"`
	To   int `json:"to"`
}

// ParticleGenerator is a particle generator's material: the template fields its shader declares,
// by name, its function records and color table, and its textures by role.
type ParticleGenerator struct {
	Ints       map[string]int32             `json:"ints"`
	Floats     map[string][]float32         `json:"floats"`
	Properties map[string]GeneratorProperty `json:"properties"`
	Color      *GeneratorColorProperty      `json:"color,omitempty"`
	Functions  []ShieldFunction             `json:"functions"`
	Colors     [][3]float32                 `json:"colors"`
	// Textures are the `bitm` GlobalIDs by role (baseMap, alphaMap, paletteMap).
	Textures map[string]uint32 `json:"-"`
	// Missing are the template fields the shader does not declare, sorted.
	Missing []string `json:"missing,omitempty"`
}

// IsParticleTemplate says whether a shader's declared parameters (Game.ShaderParameters) carry the
// template's core fields.
func IsParticleTemplate(declared map[uint32]int) bool {
	for _, name := range particleTemplateCore {
		if _, ok := declared[ShaderConstantHash(name)]; !ok {
			return false
		}
	}
	return true
}

// ReadParticleGenerator decodes generator g as a particle generator, its fields found at the
// bytes its shader declares (declared, Game.ShaderParameters).
func ReadParticleGenerator(g BeamGenerator, declared map[uint32]int) (*ParticleGenerator, error) {
	if !IsParticleTemplate(declared) {
		return nil, fmt.Errorf("library: generator %08x: shader %08x is not the particle template", g.Name, g.Shader)
	}
	f, err := readGeneratorFields(g, declared, particleTemplateFields, particleGeneratorTextures)
	if err != nil {
		return nil, err
	}
	out := &ParticleGenerator{Ints: f.ints, Floats: f.floats, Properties: f.props, Color: f.colors["colorProperty"],
		Functions: f.functions, Colors: f.table, Textures: f.textures, Missing: f.missing}
	return out, nil
}

// generatorFields are a generator's material fields read by the names its shader declares
// (readGeneratorFields), its function records and color table, and its textures by role.
type generatorFields struct {
	ints      map[string]int32
	floats    map[string][]float32
	props     map[string]GeneratorProperty
	colors    map[string]*GeneratorColorProperty
	functions []ShieldFunction
	table     [][3]float32
	textures  map[string]uint32
	missing   []string
}

// readGeneratorFields reads the fields `fields` of generator g's postprocess material constants at
// the $Globals bytes its shader declares (declared, Game.ShaderParameters; fieldOffset), the GPU
// properties as the shield's descriptors with the blended second function's input, the color
// properties with their table range (w & 7 to (w >> 3) & 7), the function records and color table
// of the alternate constants (cbPropertiesConstants), and each texture role of `textures` (the
// field holding its index -> the role) bound by TextureRegisters.
func readGeneratorFields(g BeamGenerator, declared map[uint32]int, fields map[string]genField, textures map[string]string) (*generatorFields, error) {
	c := make([]float32, 0, len(g.Constants)*4)
	for _, r := range g.Constants {
		c = append(c, r[:]...)
	}
	out := &generatorFields{ints: map[string]int32{}, floats: map[string][]float32{}, props: map[string]GeneratorProperty{},
		colors: map[string]*GeneratorColorProperty{}, textures: map[string]uint32{}}
	for name, kind := range fields {
		off, ok := fieldOffset(declared, name)
		n := map[genField]int{genInt: 1, genFloat1: 1, genFloat2: 2, genFloat3: 3}[kind]
		if kind >= genFloat4 {
			n = 4
		}
		if !ok || off%4 != 0 || off/4+n > len(c) {
			out.missing = append(out.missing, name)
			continue
		}
		d := c[off/4 : off/4+n]
		switch kind {
		case genInt:
			out.ints[name] = int32(math.Float32bits(d[0]))
		case genProperty:
			out.props[name] = generatorProperty(d)
		case genColor:
			w := toUint(d[3])
			out.colors[name] = &GeneratorColorProperty{GeneratorProperty: generatorProperty(d), From: int(w & 7), To: int(w >> 3 & 7)}
		default:
			out.floats[name] = append([]float32(nil), d...)
		}
	}
	sort.Strings(out.missing)
	for field, role := range textures {
		off, ok := declared[ShaderConstantHash(field)]
		if !ok {
			continue
		}
		for k, reg := range g.TextureRegisters {
			if reg == off && k < len(g.Textures) {
				out.textures[role] = g.Textures[k]
			}
		}
	}
	sg := &ShieldGenerator{Functions: []ShieldFunction{}, Colors: [][3]float32{}}
	if err := sg.readProperties(g.AlternateConsts); err != nil {
		return nil, fmt.Errorf("library: generator %08x: %w", g.Name, err)
	}
	out.functions, out.table = sg.Functions, sg.Colors
	return out, nil
}

// textureTransformAfter: a texture's transform (a float4) is not among the shader's declared
// parameters; it is the field after the texture's frame count (the DXIL reflections of b0475d60,
// baseMap at 112/120/128, and d4423cf1, alphaMap at 180/188/192), a float4 starting on the next
// 16-byte register (HLSL constant-buffer packing).
var textureTransformAfter = map[string]string{
	"baseMap_texture_transform":  "baseMap_texture_frameCount",
	"alphaMap_texture_transform": "alphaMap_texture_frameCount",
	// LOCAL-CHANGE (onyx, infinite-library generator_lit.go): the lit particle template's
	// lower-case names (f45bd0ca: basemap frame count 680, transform 688).
	"basemap_texture_transform":   "basemap_texture_frameCount",
	"normalmap_texture_transform": "normalmap_texture_frameCount",
}

// fieldOffset is the $Globals byte of template field `name`: the shader's declared one, or for a
// texture transform the register after its frame count (textureTransformAfter).
func fieldOffset(declared map[uint32]int, name string) (int, bool) {
	if off, ok := declared[ShaderConstantHash(name)]; ok {
		return off, true
	}
	if count, ok := textureTransformAfter[name]; ok {
		if off, ok := declared[ShaderConstantHash(count)]; ok {
			return (off + 4 + 15) &^ 15, true
		}
	}
	return 0, false
}

// generatorProperty decodes a property descriptor, its blend input with it.
func generatorProperty(d []float32) GeneratorProperty {
	p := GeneratorProperty{ShieldProperty: shieldProperty(d)}
	if p.Constant == nil && p.Blend != 0 {
		p.BlendInput = int(toUint(d[1]) >> 5 & shieldPropIndex)
	}
	return p
}

// GeneratorKind says which kind generator g of a generator system is (GeneratorBeam,
// GeneratorShield, GeneratorParticles), "" for a kind the object view does not draw, and for the
// particles kind its decoded material.
func (gm *Game) GeneratorKind(g BeamGenerator) (string, *ParticleGenerator, error) {
	kind, declared, err := gm.ShaderGeneratorKind(g.Shader)
	if err != nil || kind != GeneratorParticles {
		return kind, nil, err
	}
	pg, err := ReadParticleGenerator(g, declared)
	if err != nil {
		return "", nil, err
	}
	return GeneratorParticles, pg, nil
}

// ShaderGeneratorKind says which generator kind shader `id` draws (GeneratorKind), with the
// parameters it declares for the particles kind (ReadParticleGenerator's `declared`): the shield
// shader by its root flag, the beam shaders by their declared segmentWidth, the trail shaders by
// their declared trailPrimitiveShape, the particle template by its core fields (IsParticleTemplate).
func (gm *Game) ShaderGeneratorKind(id uint32) (string, map[uint32]int, error) {
	shader, err := gm.idx.Extract(id)
	if err != nil {
		return "", nil, fmt.Errorf("library: generator shader %08x: %w", id, err)
	}
	if ok, err := IsShieldShader(shader); err != nil {
		return "", nil, fmt.Errorf("library: generator shader %08x: %w", id, err)
	} else if ok {
		return GeneratorShield, nil, nil
	}
	declared, err := gm.ShaderParameters(id)
	if err != nil {
		return "", nil, fmt.Errorf("library: generator shader %08x: %w", id, err)
	}
	if _, ok := declared[ShaderConstantHash("segmentWidth")]; ok {
		return GeneratorBeam, nil, nil
	}
	if _, ok := declared[ShaderConstantHash("trailPrimitiveShape")]; ok {
		return GeneratorTrail, declared, nil
	}
	// LOCAL-CHANGE (onyx, infinite-library 97dfdc3f): the contrail template (generator_contrail.go).
	if IsContrailTemplate(declared) {
		return GeneratorContrail, declared, nil
	}
	// LOCAL-CHANGE (onyx, infinite-library f1205bde): the lit particle template (generator_lit.go).
	if IsLitParticleTemplate(declared) {
		return GeneratorLitParticles, declared, nil
	}
	if !IsParticleTemplate(declared) {
		return "", nil, nil
	}
	return GeneratorParticles, declared, nil
}
