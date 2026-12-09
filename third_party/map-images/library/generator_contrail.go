// LOCAL-CHANGE (onyx): ported from infinite-library 97dfdc3f, unchanged.
package library

// The contrail generators' material (docs/research/contrail-generator.md): the effect generators
// (`efge`, beam.go) whose shader declares basis_system_length, max_segment_length and tail_fade_range
// (GeneratorContrail), the older ribbon template the Frag Grenade's flight trail (efge 613bb8a0)
// and the Plasma Grenade's (efge aee18d50) draw with, shader c521017d. It is not the trail template
// of generator_trail.go: its fields have other names (segment_width, max_segment_length,
// system_color), its segment record is 36 bytes and its shared record 136, and its forward programs
// are its own. The engine runs it as compute programs over a segment buffer, as the trail: the
// initial state (b4dd4b5d) writes two segments at the emitter, the per-frame emission (d15a1738)
// removes the dead segments, re-evaluates the system's properties and lays new segments
// max_segment_length apart along the emitter's path, the event's end (d248d262) lays one last
// segment unless dontCreateEndingSegment, the update (156955e1) ages each segment and moves it, and
// the forward vertex program (db603d2b; 3f32c78b adds the TAA jitter) draws the segments as one
// camera-facing triangle strip, the pixel program (83b37c12; e3363244 the same color with the TAA
// mask target) its base map by the laid distance along the strip and the side across it.
//
// LAYOUT — the generator's postprocess material constants are the shader's $Globals (520 bytes, the
// reflection of every c521017d program), read by the names the shader declares, as the trail's:
// integers and booleans stored as integers, reals as floats, the GPU properties (the float4 fields
// the compute programs evaluate) as the shield's descriptors, system_color as a color property (the
// table between its from and to entries, b4dd4b5d L1471-L1509). The two textures' transforms are the
// float4 after their frame counts (basemap 392 -> 400, alphamap 432 -> 448).

import "fmt"

// GeneratorContrail is the contrail template (it declares basis_system_length, max_segment_length
// and tail_fade_range): ContrailMaterial.
const GeneratorContrail = "contrail"

// contrailKey are the fields only the contrail template declares; a shader declaring them all is of
// the contrail kind (ShaderGeneratorKind).
var contrailKey = []string{"basis_system_length", "max_segment_length", "tail_fade_range"}

// contrailFields are the contrail shaders' $Globals fields, by DXIL reflection name (the texture
// fields spelled as the other templates', which hash the same: ShaderConstantHash lowercases).
var contrailFields = map[string]genField{
	"lifetime": genFloat1, "max_count": genInt,
	"max_segment_length": genFloat1, "system_center_offset": genFloat3,
	"system_scale1": genProperty, "system_scale2": genProperty,
	"tintInsteadOfReplace": genInt, "colorOverrideMode": genInt,
	"system_color": genColor, "system_alpha": genProperty,
	"system_fade_in_time": genFloat1, "system_fade_out_time": genFloat1,
	"head_fade_range": genFloat2, "tail_fade_range": genFloat2, "dontCreateEndingSegment": genInt,
	"segment_lifetime": genProperty, "segment_width": genProperty,
	"alpha_black_point": genProperty, "alpha_white_point": genProperty,
	"segment_velocity_interpolant1": genFloat3, "segment_velocity_interpolant2": genFloat3,
	"segment_scale1": genProperty, "segment_scale2": genProperty,
	"segment_rotation": genProperty, "segment_rotation_rate": genProperty,
	"segment_alpha": genProperty, "segment_self_acceleration": genProperty,
	"baseMap_texture_textureIndex": genInt, "baseMap_texture_frameCount": genInt, "baseMap_texture_transform": genFloat4,
	"basemap_frameIndex": genFloat1, "basemap_animrate": genFloat1,
	"alphaMap_texture_textureIndex": genInt, "alphaMap_texture_frameCount": genInt, "alphaMap_texture_transform": genFloat4,
	"alphamap_frameIndex": genFloat1, "alphamap_animrate": genFloat1, "alphamap_use_red_channel": genInt,
	"min_screen_width": genFloat1, "max_screen_width": genFloat1,
	"depth_fade_in_range": genFloat2, "depth_fade_out_range": genFloat2,
	"intensity": genFloat1, "fresnel_intensity": genFloat1, "fresnel_power": genFloat1,
	"basis_system_length": genFloat1,
}

// contrailTextures are the contrail shaders' textures, by the field holding its index (the pixel
// program samples the base map and the alpha map, 83b37c12 L623 and L674).
var contrailTextures = map[string]string{
	"baseMap_texture_textureIndex":  "baseMap",
	"alphaMap_texture_textureIndex": "alphaMap",
}

// contrailTraced are the contrail shaders whose programs are traced (docs/research/contrail-generator.md);
// another shader of the template is not drawn.
var contrailTraced = map[uint32]bool{0xc521017d: true}

// IsContrailTemplate says whether a shader's declared parameters (Game.ShaderParameters) carry the
// contrail template's own fields.
func IsContrailTemplate(declared map[uint32]int) bool {
	for _, name := range contrailKey {
		if _, ok := declared[ShaderConstantHash(name)]; !ok {
			return false
		}
	}
	return true
}

// ContrailMaterial is a contrail generator's material: the $Globals fields its shader declares, by
// name, its GPU properties and color property, its function records and color table, and its
// textures by role.
type ContrailMaterial struct {
	Ints       map[string]int32                   `json:"ints"`
	Floats     map[string][]float32               `json:"floats"`
	Properties map[string]GeneratorProperty       `json:"properties"`
	ColorProps map[string]*GeneratorColorProperty `json:"colorProperties"`
	Functions  []ShieldFunction                   `json:"functions"`
	Colors     [][3]float32                       `json:"colors"`
	// Textures are the `bitm` GlobalIDs by role (baseMap, alphaMap).
	Textures map[string]uint32 `json:"-"`
	// Missing are the fields the shader does not declare, sorted.
	Missing []string `json:"missing,omitempty"`
}

// ReadContrailMaterial decodes generator g's material as a contrail's, its fields found at the bytes
// its shader declares (declared, Game.ShaderParameters). A shader that is not the template, or whose
// programs are not traced (contrailTraced), is an error.
func ReadContrailMaterial(g BeamGenerator, declared map[uint32]int) (*ContrailMaterial, error) {
	if !IsContrailTemplate(declared) {
		return nil, fmt.Errorf("library: generator %08x: shader %08x is not the contrail template", g.Name, g.Shader)
	}
	if !contrailTraced[g.Shader] {
		return nil, fmt.Errorf("library: contrail generator %08x: shader %08x's programs are not traced", g.Name, g.Shader)
	}
	f, err := readGeneratorFields(g, declared, contrailFields, contrailTextures)
	if err != nil {
		return nil, err
	}
	return &ContrailMaterial{Ints: f.ints, Floats: f.floats, Properties: f.props, ColorProps: f.colors,
		Functions: f.functions, Colors: f.table, Textures: f.textures, Missing: f.missing}, nil
}

// ContrailMaterialOf reads generator g's material as a contrail's from its shader's declared parameters.
func (gm *Game) ContrailMaterialOf(g BeamGenerator) (*ContrailMaterial, error) {
	declared, err := gm.ShaderParameters(g.Shader)
	if err != nil {
		return nil, err
	}
	return ReadContrailMaterial(g, declared)
}
