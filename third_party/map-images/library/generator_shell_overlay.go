// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE: added in infinite-theater-3d (not in infinite-library), for the Quantum
// Translocator's carrier shell; listed in third_party/README.md.
package library

// The body overlay generator of shader f8c345aa (efge e55a25f8, the Quantum Translocator's active
// effect 86f92e61; infinite-library docs/research/translocator.md): a shield-kind generator whose
// program is not the shield's (a1a016e3, shield_hit). Its pixel program (DXC a855ca20) samples a
// distort texture, a glitch-lines texture and a strobe texture, each through a projection or the
// mesh UV; its vertex programs (8868593c and siblings) redraw the unit's mesh pushed along the
// normal. Its postprocess material constants are the shader's $Globals (280 bytes, the reflection
// of the pixel program), read here by the names the shader declares, as the beam's are
// (generator_beam.go); the three texture transforms are the float4 after each frame count.

// shellOverlayFields are the overlay's $Globals fields, by DXIL reflection name.
var shellOverlayFields = map[string]genField{
	"extrusionDistanceProperty": genProperty,
	"shieldBaseColor":           genFloat3, "shieldBaseAlpha": genFloat1, "shieldZOffset": genFloat1,
	"enableDistortTextureProjection": genInt, "distortTextureProjection": genInt,
	"distortTexture_texture_textureIndex": genInt, "distortTexture_texture_frameCount": genInt,
	"distortTexture_texture_transform": genFloat4, "distortScrollSpeed": genFloat2,
	"glitchLinesTexture_texture_textureIndex": genInt, "glitchLinesTexture_texture_frameCount": genInt,
	"glitchLinesTexture_texture_transform": genFloat4, "glitchLinesScrollSpeed": genFloat2,
	"glitchBrightness": genFloat1, "shieldGlitchColor": genFloat3,
	"enableGlitchTextureProjection": genInt, "glitchTextureProjection": genInt, "distortGlitch": genFloat1,
	"fadeGlitchOnEdge": genInt, "glitchEdgeFadeRangeInv": genFloat1, "glitchEdgeFadeCutoff": genFloat1,
	"strobeTexture_texture_textureIndex": genInt, "strobeTexture_texture_frameCount": genInt,
	"strobeTexture_texture_transform": genFloat4, "strobeScrollSpeed": genFloat2,
	"strobeFalloff": genFloat1, "strobeBrightness": genFloat1, "shieldStrobeColor": genFloat3, "strobeBase": genFloat1,
	"enableStrobeTextureProjection": genInt, "strobeTextureProjection": genInt, "distortStrobe": genFloat1,
	"shieldEffectsBrightness": genFloat1, "selfIllumIntensity": genFloat1, "exposureAmount": genFloat1,
}

// shellOverlayTextures are the overlay's textures, by the field holding its index.
var shellOverlayTextures = map[string]string{
	"distortTexture_texture_textureIndex":     "distortTexture",
	"glitchLinesTexture_texture_textureIndex": "glitchLinesTexture",
	"strobeTexture_texture_textureIndex":      "strobeTexture",
}

func init() {
	// The overlay's texture transforms, undeclared like the template's (fieldOffset).
	textureTransformAfter["distortTexture_texture_transform"] = "distortTexture_texture_frameCount"
	textureTransformAfter["glitchLinesTexture_texture_transform"] = "glitchLinesTexture_texture_frameCount"
	textureTransformAfter["strobeTexture_texture_transform"] = "strobeTexture_texture_frameCount"
}

// ShellOverlayMaterial is an overlay generator's material: its declared fields by name, its GPU
// properties, and its textures by role.
type ShellOverlayMaterial struct {
	Ints       map[string]int32             `json:"ints"`
	Floats     map[string][]float32         `json:"floats"`
	Properties map[string]GeneratorProperty `json:"properties"`
	// Textures are the `bitm` GlobalIDs by role (distortTexture, glitchLinesTexture, strobeTexture).
	Textures map[string]uint32 `json:"-"`
	// Missing are the fields the shader does not declare, sorted.
	Missing []string `json:"missing,omitempty"`
}

// ShellOverlayMaterialOf reads generator g's material as the f8c345aa overlay's, from its shader's
// declared parameters.
func (gm *Game) ShellOverlayMaterialOf(g BeamGenerator) (*ShellOverlayMaterial, error) {
	declared, err := gm.ShaderParameters(g.Shader)
	if err != nil {
		return nil, err
	}
	f, err := readGeneratorFields(g, declared, shellOverlayFields, shellOverlayTextures)
	if err != nil {
		return nil, err
	}
	return &ShellOverlayMaterial{Ints: f.ints, Floats: f.floats, Properties: f.props, Textures: f.textures, Missing: f.missing}, nil
}
