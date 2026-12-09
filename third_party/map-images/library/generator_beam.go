// LOCAL-CHANGE: Ported from infinite-library b222e6b4.
package library

// The beam generators' material (docs/SOLVED.md "Effect generators drawn", "The beam generator"):
// the effect generators (`efge`, beam.go) whose shader declares `segmentWidth` (GeneratorBeam:
// shdv db4e7b09, the Shock Rifle's beam, b3afcad4 its chain, 5d7a9098). The engine runs a beam as
// compute programs over a segment buffer, as the particle template runs its particles
// (generator_particles.go). The programs (DXC listings, research only, under
// %TEMP%\infinite-library-dxc\, of shdv db4e7b09): f54bf56e the initial state, d753b777 the
// per-frame system state, b205c39e the segment update, vertex 4f5ef34e and pixel 6a8e48e0 the
// forward draw. effects.js (Beams) runs them; this reads what they read.
//
// LAYOUT — the generator's postprocess material constants are the shader's $Globals (688 bytes,
// the reflection of vertex program 4f5ef34e), read by the names the shader declares, as the
// template's: integers and booleans stored as integers, reals as floats, the GPU properties (the
// float4 fields the compute programs evaluate: segmentWidth, the rotations, the displacements,
// the fades, intensity, baseMapFrameIndexInput) as the shield's descriptors, and tint1 and tint2
// as color properties (f54bf56e L10574: the segment color is tint1's table color times tint2's).
// The texture transforms are not declared: each is the float4 after its frame count (baseMap 344
// -> 352, alphaMap 432 -> 448, the reflection), as the template's (fieldOffset).

// beamFields are the beam shaders' $Globals fields the page reads, by DXIL reflection name.
var beamFields = map[string]genField{
	"useExposureOverride": genInt, "exposureAmount": genFloat1,
	"beamShape": genInt, "beamNumSides": genInt, "reverseDirection": genInt, "beamGrowthMode": genInt,
	"max_count": genInt, "min_count": genInt, "initialCount": genInt, "lifetime": genFloat1, "segmentsPerWU": genFloat1,
	"baseSplineStartBezierTension": genProperty, "baseSplineEndBezierTension": genProperty,
	"reverseEndTangent": genInt, "clampTensionWorldSpace": genInt, "baseSplineTensionClampRange": genFloat2,
	"baseSplineTensionClampMax": genFloat1, "globalScaleAffectsTangents": genInt,
	"segmentWidth": genProperty, "segmentWidth2": genProperty,
	"applySegmentWidthDistanceMultiplier": genInt, "segmentWidthDistanceMin": genFloat1,
	"segmentWidthDistanceMax": genFloat1, "segmentWidthMultiplierMin": genFloat1, "segmentWidthMultiplierMax": genFloat1,
	"beamInitialRotation": genProperty, "beamRotationRate": genProperty,
	"segmentInitialRotation": genProperty, "segmentRotationRate": genProperty,
	"instanceDisplacementBasisMode": genInt, "displacementMultiplyBySystemLength": genInt,
	"displacementStrength": genProperty, "displacementStrength2": genProperty,
	"displacementX": genProperty, "displacementY": genProperty, "displacementZ": genProperty,
	"baseMap_texture_textureIndex": genInt, "baseMap_texture_frameCount": genInt,
	"baseMap_texture_transform": genFloat4, "baseMapRotation": genInt, "baseMapSingleChannelColor": genInt,
	"baseMapFrameIndexInput": genProperty, "baseMapAnimRate": genFloat1,
	"paletteMap_texture_textureIndex": genInt, "paletteMap_texture_frameCount": genInt,
	"paletteMapFrameIndexInput": genFloat1, "paletteMapAnimRate": genFloat1,
	"alphaMap_texture_textureIndex": genInt, "alphaMap_texture_frameCount": genInt,
	"alphaMap_texture_transform": genFloat4, "alphaMapRotation": genInt, "alphaMapFrameIndexInput": genFloat1,
	"alphaMapAnimRate": genFloat1, "alphaMapUseRedChannel": genInt,
	"alphaTextureBlackPoint": genFloat1, "alphaTextureWhitePoint": genFloat1, "alphaTextureMidPoint": genFloat1,
	"baseFade": genProperty, "headFade": genProperty, "tailFade": genProperty, "fadeFeathering": genFloat1,
	"doEdgeFade": genInt, "edgeFadePower": genFloat1, "DepthFadeRange": genFloat1, "DepthFadeInvert": genInt,
	"multiplyDistanceFadeByParentEffectScale": genInt,
	"nearFadeFalloffRange":                    genFloat2, "nearFadeFalloffReduction": genFloat1,
	"farFadeFalloffRange": genFloat2, "farFadeFalloffReduction": genFloat1,
	"tint1": genColor, "tint2": genColor, "tintInsteadOfReplace": genInt, "colorOverrideMode": genInt,
	"intensity": genProperty,
}

// beamTextures are the beam shaders' textures, by the field holding its index (the pixel program
// 6a8e48e0 samples all three: the base map, the palette at the base's red, the alpha map).
var beamTextures = map[string]string{
	"baseMap_texture_textureIndex":    "baseMap",
	"paletteMap_texture_textureIndex": "paletteMap",
	"alphaMap_texture_textureIndex":   "alphaMap",
}

// BeamMaterial is a beam generator's material: the $Globals fields its shader declares, by name,
// its GPU properties and color properties, its function records and color table, and its textures
// by role.
type BeamMaterial struct {
	Ints       map[string]int32                   `json:"ints"`
	Floats     map[string][]float32               `json:"floats"`
	Properties map[string]GeneratorProperty       `json:"properties"`
	ColorProps map[string]*GeneratorColorProperty `json:"colorProperties"`
	Functions  []ShieldFunction                   `json:"functions"`
	Colors     [][3]float32                       `json:"colors"`
	// Textures are the `bitm` GlobalIDs by role (baseMap, paletteMap, alphaMap).
	Textures map[string]uint32 `json:"-"`
	// Missing are the fields the shader does not declare, sorted.
	Missing []string `json:"missing,omitempty"`
}

// ReadBeamMaterial decodes generator g's material as a beam's, its fields found at the bytes its
// shader declares (declared, Game.ShaderParameters).
func ReadBeamMaterial(g BeamGenerator, declared map[uint32]int) (*BeamMaterial, error) {
	f, err := readGeneratorFields(g, declared, beamFields, beamTextures)
	if err != nil {
		return nil, err
	}
	return &BeamMaterial{Ints: f.ints, Floats: f.floats, Properties: f.props, ColorProps: f.colors,
		Functions: f.functions, Colors: f.table, Textures: f.textures, Missing: f.missing}, nil
}

// BeamMaterialOf reads generator g's material as a beam's from its shader's declared parameters.
func (gm *Game) BeamMaterialOf(g BeamGenerator) (*BeamMaterial, error) {
	declared, err := gm.ShaderParameters(g.Shader)
	if err != nil {
		return nil, err
	}
	return ReadBeamMaterial(g, declared)
}
