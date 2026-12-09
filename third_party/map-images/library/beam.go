package library

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library 795d7b6.

// The generator system (`efge`) an effect part uses to draw a beam: the GPU particle generator
// that stretches a bright line between two points (the Shock Rifle's white beam from muzzle to
// hit, the part its firing effect names beside its particle systems).
//
// LAYOUT (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/efge.xml,
// https://github.com/Z-15/Halo-Infinite-Tag-Editor/blob/master/Halo-Infinite-Tag-Editor/Tag_Structures/efge.xml,
// field sizes from that repository's InfiniteRuntimeTagViewer/Halo/TagObjects/TagLayouts.cs; the
// files carry no license and are not vendored). The record sizes are the walked sums of the
// definition's field sizes, checked against every block on every read here, and against every
// `efge` of the default and Forge modules by mapextractor's census (himap/efge.go, 970 tags,
// 2026-11-21) and by census_beam_gamefiles_test.go against the whole installation:
//
//	root (0x50)             +0x10 `parent` tag reference, +0x2c flags (12 named bits), +0x30
//	                        camera distance range 2 x f32, +0x38 generators block
//	generator (0x148)      +0x00 name StringID, +0x0c material shader (`shdv`), +0x28 material
//	                        parameters block, +0x3c postprocess definition block, +0x64 alpha
//	                        blend mode, +0x70/+0x8c emitter asset/model, +0xa8/+0xc4 renderer
//	                        asset/model, +0xe0/+0xfc goal asset/model, +0x11c max instance count,
//	                        +0x120 max lifetime, +0x124 max vertex count per instance, +0x128
//	                        primitive topology
//	material parameter     0xa0: +0x00 name StringID, +0x04 type, +0x08 bitmap reference, +0x24
//	                       color 4 x f32, +0x34 real f32, +0x38 vector 3 x f32, +0x44 int/bool,
//	                       +0x8c register offset, +0x8e register size, +0x74 parameter flags
//	postprocess (0xa0)     +0x00 textures block (0x38 each, bitmap reference at +0x00), +0x54
//	                        alpha blend mode, +0x58 material constants block (16-byte registers),
//	                        +0x6c alternate constants block (the generator compute program's
//	                        cbPropertiesConstants on a shield generator, shield_overlay.go)
//
// A generator's material is how the engine feeds its shader: each material parameter is a named
// constant (a bitmap, a color, a real, a vector, an int/bool) at the register the postprocess
// material constants' registers fill; the postprocess definition's textures and registers are
// the same data the shader binds.

import "fmt"

// Group of a generator system.
const groupGenerator = "efge"

// Layout of a generator system (see the header).
const (
	beamRootSize      = 0x50
	beamOffParent     = 0x10
	beamOffFlags      = 0x2c
	beamOffCamera     = 0x30
	beamOffGenerators = 0x38

	beamGenSize       = 0x148
	beamGenOffName    = 0x00
	beamGenOffFlags   = 0x04
	beamGenOffRadius  = 0x08
	beamGenOffShader  = 0x0c
	beamGenOffParams  = 0x28
	beamGenOffPost    = 0x3c
	beamGenOffBlend   = 0x64
	beamGenOffSort    = 0x65
	beamGenOffEmitA   = 0x70
	beamGenOffEmitM   = 0x8c
	beamGenOffRendA   = 0xa8
	beamGenOffRendM   = 0xc4
	beamGenOffGoalA   = 0xe0
	beamGenOffGoalM   = 0xfc
	beamGenOffMaxIn   = 0x11c
	beamGenOffMaxLife = 0x120
	beamGenOffMaxVer  = 0x124
	beamGenOffTopo    = 0x128

	beamParamSize      = 0xa0
	beamParamOffName   = 0x00
	beamParamOffType   = 0x04
	beamParamOffBitmap = 0x08
	beamParamOffColor  = 0x24
	beamParamOffReal   = 0x34
	beamParamOffVector = 0x38
	beamParamOffInt    = 0x44
	beamParamOffPFlags = 0x74
	beamParamOffRegOff = 0x8c
	beamParamOffRegSz  = 0x8e

	beamPostSize        = 0xa0
	beamPostOffTex      = 0x00
	beamPostOffBlend    = 0x54
	beamPostOffConst    = 0x58
	beamPostOffAltConst = 0x6c // after the 20-byte constants block field (himap/efge.go's walked layout)
	beamTexSize         = 0x38
	beamTexOffBitmap    = 0x00
	beamTexOffRegister  = 0x2a // "bindless parameter register offset" u16: the $Globals byte of its index
	beamConstSize       = 16
)

// beamParamTypes are the values of a material parameter's type field, in definition order.
var beamParamTypes = []string{"bitmap", "real", "int", "bool", "color", "scalar gpu property",
	"color gpu property", "string", "preset"}

// beamRoles names what the beam's shaders do with each of their material parameters. The keys are
// the StringIDs (HashName) of the shaders' $Globals fields and texture resources, which the
// parameters feed one to one (the register offset in the parameter places it); both beam shaders
// carry the same $Globals
// (shdv db4e7b09, the Shock Rifle's beam, and shdv b3afcad4, its chain; the fields and their
// offsets are read off the DXC disassembly under %TEMP%\infinite-library-dxc\).
var beamRoles = map[uint32]string{
	HashName("writeLightingIntensity"):                  "writes the beam into the lighting buffer (additive HDR)",
	HashName("useExposureOverride"):                     "uses the fixed exposure below instead of the view's",
	HashName("exposureAmount"):                          "the fixed exposure (with useExposureOverride)",
	HashName("beamShape"):                               "ribbon cross-section mode (0: flat camera-facing ribbon)",
	HashName("beamNumSides"):                            "sides of the ribbon per segment",
	HashName("reverseDirection"):                        "reverses the beam's direction",
	HashName("beamGrowthMode"):                          "how the beam grows between emitter and goal",
	HashName("max_count"):                               "maximum segment count",
	HashName("min_count"):                               "minimum segment count",
	HashName("initialCount"):                            "initial segment count",
	HashName("lifetime"):                                "beam lifetime in seconds",
	HashName("segmentsPerWU"):                           "segments per world unit of beam",
	HashName("baseSplineStartBezierTension"):            "Bezier tension at the emitter end of the path spline",
	HashName("baseSplineEndBezierTension"):              "Bezier tension at the goal end of the path spline",
	HashName("reverseEndTangent"):                       "reverses the goal end tangent",
	HashName("clampTensionWorldSpace"):                  "clamps the spline tension in world space",
	HashName("baseSplineTensionClampRange"):             "the spline tension clamp range (x, y)",
	HashName("baseSplineTensionClampMax"):               "the spline tension clamp maximum",
	HashName("globalScaleAffectsTangents"):              "the effect's scale reaches the spline tangents",
	HashName("segmentWidth"):                            "ribbon width: full width (x), per-side (y, z, w)",
	HashName("segmentWidth2"):                           "secondary ribbon width (x)",
	HashName("applySegmentWidthDistanceMultiplier"):     "the camera distance multiplies the ribbon width",
	HashName("segmentWidthDistanceMin"):                 "the width multiplier's distance range, near end",
	HashName("segmentWidthDistanceMax"):                 "the width multiplier's distance range, far end",
	HashName("segmentWidthMultiplierMin"):               "the width multiplier, at the near end",
	HashName("segmentWidthMultiplierMax"):               "the width multiplier, at the far end",
	HashName("beamInitialRotation"):                     "the beam's initial rotation (radians)",
	HashName("beamRotationRate"):                        "the beam's rotation rate (radians/s)",
	HashName("segmentInitialRotation"):                  "the segments' initial twist (the wobble's phase)",
	HashName("segmentRotationRate"):                     "the segments' twist rate (radians/s)",
	HashName("instanceDisplacementBasisMode"):           "the displacement (jitter) basis",
	HashName("displacementMultiplyBySystemLength"):      "the displacement scales with the beam's length",
	HashName("displacementStrength"):                    "displacement strength (x, y, z, w)",
	HashName("displacementStrength2"):                   "secondary displacement strength",
	HashName("displacementX"):                           "jitter amplitude along x (per segment)",
	HashName("displacementY"):                           "jitter amplitude along y (per segment)",
	HashName("displacementZ"):                           "jitter amplitude along z (per segment)",
	HashName("baseMap_texture"):                         "base map texture (slot 0: the streak map drawn along the ribbon)",
	HashName("baseMap_texture_textureIndex"):            "base map texture resource index",
	HashName("baseMap_texture_samplerIndex"):            "base map sampler index",
	HashName("baseMap_texture_frameCount"):              "base map frame count",
	HashName("baseMap_texture_transform"):               "base map UV transform: scale (x, y), offset (z, w)",
	HashName("baseMapRotation"):                         "base map rotation in quarter turns",
	HashName("baseMapSingleChannelColor"):               "reads the base map color from g (not rgb)",
	HashName("baseMapFrameIndexInput"):                  "base map frame input (the time term of the scroll)",
	HashName("baseMapAnimRate"):                         "base map scroll speed in UVs per second",
	HashName("paletteMap_texture"):                      "palette map texture array (slot 1: color ramp and alpha, 4 layers)",
	HashName("paletteMap_texture_textureIndex"):         "palette map texture resource index",
	HashName("paletteMap_texture_samplerIndex"):         "palette map sampler index",
	HashName("paletteMap_texture_frameCount"):           "palette map frame count",
	HashName("paletteMapFrameIndexInput"):               "palette map frame input",
	HashName("paletteMapAnimRate"):                      "palette map animation rate",
	HashName("baseFade"):                                "base fade (x)",
	HashName("headFade"):                                "fade at the emitter end: range (x), strength (y)",
	HashName("tailFade"):                                "fade at the goal end: range (x), strength (y)",
	HashName("fadeFeathering"):                          "feathering width of the head and tail fades",
	HashName("doEdgeFade"):                              "fades the ribbon's edges across its width",
	HashName("edgeFadePower"):                           "power of the edge fade",
	HashName("DepthFadeRange"):                          "depth fade range",
	HashName("DepthFadeInvert"):                         "inverts the depth fade",
	HashName("multiplyDistanceFadeByParentEffectScale"): "the distance fade scales with the parent effect",
	HashName("nearFadeFalloffRange"):                    "near-camera fade range (x, y)",
	HashName("nearFadeFalloffReduction"):                "reduction at the near-camera fade's end",
	HashName("farFadeFalloffRange"):                     "far-camera fade range (x, y)",
	HashName("farFadeFalloffReduction"):                 "reduction at the far-camera fade's end",
	HashName("tint1"):                                   "tint 1 (multiplied into the palette color)",
	HashName("tint2"):                                   "tint 2 (the chain shader's second tint)",
	HashName("tintInsteadOfReplace"):                    "tints the palette color instead of replacing it",
	HashName("colorOverrideMode"):                       "UV color override mode",
	HashName("intensity"):                               "HDR intensity of the lighting write",
	HashName("reverseUDirection"):                       "reverses the u direction",
	HashName("shared_size_in_dwords"):                   "shared per-instance data, in dwords",
	HashName("instance_size_in_dwords"):                 "per-instance data, in dwords",
	HashName("taaMaskConstants"):                        "TAA mask constants",
}

// Role is what the beam's shaders do with the parameter, "" when its name is not one of the
// shaders' $Globals fields or texture resources.
func (p BeamParameter) Role() string { return beamRoles[p.Name] }

// beamGenAlphaBlends are the values of a generator's alpha blend mode, in definition order
// (the community layout's list; the census of the whole installation names which are in use).
var beamGenAlphaBlends = []string{"opaque", "additive", "multiply", "alpha_blend", "double_multiply",
	"pre_multiplied_alpha", "maximum", "multiply_add", "add_src_times_dstalpha", "add_src_times_srcalpha",
	"inv_alpha_blend", "overdraw_apply", "decal", "minimum", "revsubtract", "alpha_blend_max",
	"opaque_alpha_blend", "alpha_blend_additive_transparent", "unused0", "decal_alpha_blend",
	"decal_add_src_times_src_alpha", "decal_multiply_add", "wpf_no_color_blend_mode", "decal opaque",
	"accumulate_pre_multiplied_alpha", "wpf_blend_mode", "accumulate_multiply_add", "accumulate_alpha_blend",
	"accumulate_inverse_alpha_blend", "accumulate_additive", "accumulate_additive_transparent",
	"accumulate_add_src_times_srcalpha", "accumulate_multiply", "alpha_blend_for_display_planes",
	"texturePainter_SrcAddDestMult", "texturePainter_DestMultSubSrc", "logical OR", "logical AND",
	"decal_multiply", "decal_double_multiply", "fourChannelAdditive", "wpf_additive_blend_mode", "cloud apply",
	"subsurfaceScattering_convolution", "reflectionOcclusionMask", "TAA mask Additive",
	"TAA mask RevSubtract", "TAA mask Multiply", "TAA mask DoubleMultiply",
	"TAA mask PreMultipliedAlpha", "TAA mask MultiplyAdd", "TAA mask AlphaBlend",
	"TAA mask AddSrcTimesDstAlpha", "TAA mask AddSrcTimesSrcAlpha", "TAA mask AdditiveTransparent",
	"TAA mask Alpha Blend for Display Plane", "TAA Velocity Additive", "TAA Velocity RevSubtract",
	"TAA Velocity Multiply", "TAA Velocity DoubleMultiply", "TAA Velocity PreMultipliedAlpha",
	"TAA Velocity MultiplyAdd", "TAA Velocity AlphaBlend", "TAA Velocity AddSrcTimesDstAlpha",
	"TAA Velocity AddSrcTimesSrcAlpha", "TAA Velocity AdditiveTransparent",
	"TAA Velocity Alpha Blend for Display Plane", "DeferredDecalsResolve", "decal_ao_opaque",
	"decal_ao_alpha_blend", "decal_sss_blend", "Hud Damage Alpha Blend"}

// BeamParameter is one named constant of a generator's material: what its shader reads by that
// name, at the register the postprocess constants fill.
type BeamParameter struct {
	Name        uint32
	Type        int
	Bitmap      uint32
	Color       [4]float32
	Real        float32
	Vector      [3]float32
	IntBool     int32
	RegisterOff int
	RegisterSz  int
	Flags       int
}

// BeamGenerator is one generator of a generator system.
type BeamGenerator struct {
	Name           uint32
	Flags          int
	BoundingRadius float32
	Shader         uint32
	ShaderGroup    string
	Parameters     []BeamParameter
	Textures       []uint32
	// TextureRegisters is, for each of Textures, the $Globals byte offset of the shader's index of
	// that texture (the postprocess texture's "bindless parameter register offset"): which shader
	// texture it binds.
	TextureRegisters []int
	// Constants are the postprocess material constants' registers, four floats each.
	Constants       []BeamConstantRegister
	AlternateConsts []BeamConstantRegister
	AlphaBlend      int
	SortLayer       int
	EmitterAsset    uint32
	EmitterModel    uint32
	RendererAsset   uint32
	RendererModel   uint32
	GoalAsset       uint32
	GoalModel       uint32
	MaxInstances    int
	MaxLifetime     float32
	MaxVertices     int
	Topology        uint32
}

// BeamConstantRegister is one 16-byte register of a postprocess constants block.
type BeamConstantRegister [4]float32

// BeamSystem is a generator system: its flags, its camera range and its generators.
type BeamSystem struct {
	ID          uint32
	Flags       int
	CameraRange [2]float32
	Generators  []BeamGenerator
}

// ReadBeamSystem reads the decompressed `efge` tag `tag` (GlobalID id). A block whose size does
// not fit its record layout is an error (the layout would be wrong for this build).
func ReadBeamSystem(id uint32, tag []byte) (*BeamSystem, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: generator %08x: %w", id, err)
	}
	root, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: generator %08x: %w", id, err)
	}
	rb := n.bytes(root)
	if len(rb) != beamRootSize {
		return nil, fmt.Errorf("library: generator %08x: root of %d bytes, %d measured", id, len(rb), beamRootSize)
	}
	out := &BeamSystem{ID: id, Flags: u32(rb, beamOffFlags),
		CameraRange: [2]float32{finite(f32At(rb, beamOffCamera)), finite(f32At(rb, beamOffCamera+4))}}
	gens, ng, err := n.records(root, beamOffGenerators, beamGenSize)
	if err != nil {
		return nil, fmt.Errorf("library: generator %08x generators: %w", id, err)
	}
	gBlock := n.tagBlock(root, beamOffGenerators)
	for k := 0; k < ng; k++ {
		g := gens[k*beamGenSize : (k+1)*beamGenSize]
		gen := BeamGenerator{
			Name:           uint32(u32(g, beamGenOffName)),
			Flags:          u32(g, beamGenOffFlags),
			BoundingRadius: finite(f32At(g, beamGenOffRadius)),
			MaxInstances:   u32(g, beamGenOffMaxIn),
			MaxLifetime:    finite(f32At(g, beamGenOffMaxLife)),
			MaxVertices:    u32(g, beamGenOffMaxVer),
			Topology:       uint32(u32(g, beamGenOffTopo)),
			SortLayer:      int(g[beamGenOffSort]),
		}
		gen.Shader, gen.ShaderGroup = tagRef(g, beamGenOffShader)
		gen.AlphaBlend = int(g[beamGenOffBlend])
		gen.EmitterAsset, _ = tagRef(g, beamGenOffEmitA)
		gen.EmitterModel, _ = tagRef(g, beamGenOffEmitM)
		gen.RendererAsset, _ = tagRef(g, beamGenOffRendA)
		gen.RendererModel, _ = tagRef(g, beamGenOffRendM)
		gen.GoalAsset, _ = tagRef(g, beamGenOffGoalA)
		gen.GoalModel, _ = tagRef(g, beamGenOffGoalM)
		params, np, err := n.records(gBlock, k*beamGenSize+beamGenOffParams, beamParamSize)
		if err != nil {
			return nil, fmt.Errorf("library: generator %08x generator %d parameters: %w", id, k, err)
		}
		for p := 0; p < np; p++ {
			pb := params[p*beamParamSize : (p+1)*beamParamSize]
			out := BeamParameter{
				Name: uint32(u32(pb, beamParamOffName)),
				Type: u32(pb, beamParamOffType),
				Color: [4]float32{finite(f32At(pb, beamParamOffColor)), finite(f32At(pb, beamParamOffColor+4)),
					finite(f32At(pb, beamParamOffColor+8)), finite(f32At(pb, beamParamOffColor+12))},
				Real: finite(f32At(pb, beamParamOffReal)),
				Vector: [3]float32{finite(f32At(pb, beamParamOffVector)), finite(f32At(pb, beamParamOffVector+4)),
					finite(f32At(pb, beamParamOffVector+8))},
				IntBool:     int32(u32(pb, beamParamOffInt)),
				RegisterOff: int(u16(pb, beamParamOffRegOff)),
				RegisterSz:  int(u16(pb, beamParamOffRegSz)),
				Flags:       int(pb[beamParamOffPFlags]),
			}
			out.Bitmap, _ = tagRef(pb, beamParamOffBitmap)
			gen.Parameters = append(gen.Parameters, out)
		}
		post := n.tagBlock(gBlock, k*beamGenSize+beamGenOffPost)
		if post < 0 {
			return nil, fmt.Errorf("library: generator %08x generator %d names no postprocess definition", id, k)
		}
		pb := n.bytes(post)
		if len(pb) != beamPostSize {
			return nil, fmt.Errorf("library: generator %08x generator %d postprocess: %d bytes, %d measured",
				id, k, len(pb), beamPostSize)
		}
		tex, nt, err := n.records(post, beamPostOffTex, beamTexSize)
		if err != nil {
			return nil, fmt.Errorf("library: generator %08x generator %d postprocess textures: %w", id, k, err)
		}
		for t := 0; t < nt; t++ {
			if id, _ := tagRef(tex, t*beamTexSize+beamTexOffBitmap); id != 0 {
				gen.Textures = append(gen.Textures, id)
				gen.TextureRegisters = append(gen.TextureRegisters, int(u16(tex, t*beamTexSize+beamTexOffRegister)))
			}
		}
		if gen.Constants, err = readBeamRegisters(n, post, beamPostOffConst); err != nil {
			return nil, fmt.Errorf("library: generator %08x generator %d material constants: %w", id, k, err)
		}
		if gen.AlternateConsts, err = readBeamRegisters(n, post, beamPostOffAltConst); err != nil {
			return nil, fmt.Errorf("library: generator %08x generator %d alternate constants: %w", id, k, err)
		}
		out.Generators = append(out.Generators, gen)
	}
	return out, nil
}

// readBeamRegisters reads the 16-byte registers of the constants block `owner` holds at `field`.
func readBeamRegisters(n *tagNavigator, owner, field int) ([]BeamConstantRegister, error) {
	b, nb, err := n.records(owner, field, beamConstSize)
	if err != nil {
		return nil, err
	}
	out := make([]BeamConstantRegister, 0, nb)
	for r := 0; r < nb; r++ {
		reg := BeamConstantRegister{finite(f32At(b, r*beamConstSize)), finite(f32At(b, r*beamConstSize+4)),
			finite(f32At(b, r*beamConstSize+8)), finite(f32At(b, r*beamConstSize+12))}
		out = append(out, reg)
	}
	return out, nil
}

// BeamSystem reads the generator system `id`.
func (gm *Game) BeamSystem(id uint32) (*BeamSystem, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != groupGenerator {
		return nil, fmt.Errorf("library: %08x is not an %q tag of the modules", id, groupGenerator)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: generator %08x: %w", id, err)
	}
	return ReadBeamSystem(id, tag)
}
