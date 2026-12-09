// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/efge.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — efge.go: the generator system (`efge`), the effect part that runs GPU particle
// generators. A census reader: it walks every block of the layout and lists what it finds, it does
// not draw anything.
//
// LAYOUT (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/efge.xml,
// https://github.com/Z-15/Halo-Infinite-Tag-Editor/blob/master/Halo-Infinite-Tag-Editor/Tag_Structures/efge.xml,
// field sizes from that repository's InfiniteRuntimeTagViewer/Halo/TagObjects/TagLayouts.cs; the
// files carry no license and are not vendored). The definition carries no group name; its root
// flags field is "Generator system flags" and its one top-level block "Generators", so an `efge`
// is a generator system: a list of generators, each a material plus up to three particle models
// (emit from, render with, goal) and emitter, simulator and renderer pipeline states, with a
// system flag "Needs depth for compute shaders" (GPU particles, read from those names).
// efgeLayout below transcribes the definition field by field;
// offsets are the walked sums of the sizes, and every block size is checked against the live tag
// on every read:
//
//	root (0x50 bytes)              +0x10 `parent` tag reference, +0x2c flags, +0x38 generators block
//	generator (0x148 bytes)        +0x00 name, +0x0c material shader reference, +0x28 material
//	                               parameters block, +0x3c postprocess definition block, +0x64
//	                               alpha blend mode, +0x70/+0x8c emitter asset/model, +0xa8/+0xc4
//	                               renderer asset/model, +0xe0/+0xfc goal asset/model, +0x128
//	                               primitive topology
//	material parameter (0x9c)      +0x04 type, +0x08 bitmap reference, +0x80 function parameters
//	function (0x30)                +0x00 type, +0x18 data field
//	postprocess definition (0xa0)  +0x00 textures (0x38 each, bitmap reference at +0x00), +0x18
//	                               functions (0x30), +0x2c function parameters (0x08), +0x40 extern
//	                               parameters (0x0c), +0x58/+0x6c material/alternate constants (0x10)
//
// The layout is walked by taglayout.go, which reads tag blocks and tag references with the effe
// helpers (effects.go: childBlock, readTagRef). The "runtime queryable properties table" array is
// 4 bytes, the sum of its four one-byte children, as TagLayouts.cs walks it.
//
// MEASURED (2026-11-21, every `efge` of the default and Forge modules, 970 tags,
// census_efge_gamefiles_test.go): all 970 read; every block present in the data has exactly the
// size above times its count (generators, postprocess definitions, textures, functions, function
// parameters, material and alternate constants), and no tag holds a tag block the layout does
// not account for. Two blocks are empty in every tag, so their record layouts are not checked
// by the data: the material's "material parameters" (with its nested function parameters) and
// the postprocess "extern parameters". Every padding field is zero or the compiler's fill byte
// 0xbc; no flags bit or enum value outside the definition's names is set. References: every
// material shader resolves to `shdv`, every texture to `bitm`, every particle model to `pmdf`;
// the particle asset references beside them (18, five distinct targets) are stored as group
// `past`, which the default and Forge modules hold none of. No field says what a generator
// makes; the particle-model slots and the primitive topology tell them apart: 1182 of the 1201
// generators fill no particle-model slot (topology 4), 12 a goal model (4), 6 a renderer model
// (3) and 1 an emitter model (4).
package himap

import "fmt"

// GroupeGenerateur is the group of a generator system.
const GroupeGenerateur = "efge"

// Sizes the census checks the transcribed layout against (see the header).
const (
	efgeRootSize      = 0x50
	efgeGeneratorSize = 0x148
)

// efgeAlphaBlendModes are the values of the "alpha blend mode" enum, in definition order.
var efgeAlphaBlendModes = []string{"opaque", "additive", "multiply", "alpha_blend", "double_multiply",
	"pre_multiplied_alpha", "maximum", "multiply_add", "add_src_times_dstalpha", "add_src_times_srcalpha",
	"inv_alpha_blend", "overdraw_apply", "decal", "minimum", "revsubtract", "alpha_blend_max",
	"opaque_alpha_blend", "alpha_blend_additive_transparent", "unused0", "decal_alpha_blend",
	"decal_add_src_times_src_alpha", "decal_multiply_add", "wpf_no_color_blend_mode", "decal opaque",
	"accumulate_pre_multiplied_alpha", "wpf_blend_mode", "accumulate_multiply_add", "accumulate_alpha_blend",
	"accumulate_inverse_alpha_blend", "accumulate_additive", "accumulate_additive_transparent",
	"accumulate_add_src_times_srcalpha", "accumulate_multiply", "alpha_blend_for_display_planes",
	"texturePainter_SrcAddDestMult", "texturePainter_DestMultSubSrc", "logical OR", "logical AND",
	"decal_multiply", "decal_double_multiply", "fourChannelAdditive", "wpf_additive_blend_mode", "cloud apply",
	"subsurfaceScattering_convolution", "reflectionOcclusionMask", "TAA mask Additive", "TAA mask RevSubtract",
	"TAA mask Multiply", "TAA mask DoubleMultiply", "TAA mask PreMultipliedAlpha", "TAA mask MultiplyAdd",
	"TAA mask AlphaBlend", "TAA mask AddSrcTimesDstAlpha", "TAA mask AddSrcTimesSrcAlpha",
	"TAA mask AdditiveTransparent", "TAA mask Alpha Blend for Display Plane", "TAA Velocity Additive",
	"TAA Velocity RevSubtract", "TAA Velocity Multiply", "TAA Velocity DoubleMultiply",
	"TAA Velocity PreMultipliedAlpha", "TAA Velocity MultiplyAdd", "TAA Velocity AlphaBlend",
	"TAA Velocity AddSrcTimesDstAlpha", "TAA Velocity AddSrcTimesSrcAlpha", "TAA Velocity AdditiveTransparent",
	"TAA Velocity Alpha Blend for Display Plane", "DeferredDecalsResolve", "decal_ao_opaque",
	"decal_ao_alpha_blend", "decal_sss_blend", "Hud Damage Alpha Blend"}

// efgeFunctionTypes are the values of a function's "type" enum.
var efgeFunctionTypes = []string{"value", "color", "scale uniform", "scale u", "scale v", "offset u",
	"offset v", "frame index", "alpha"}

// efgeFunctionLayout is a function record (0x30 bytes); the definition uses it under two names.
func efgeFunctionLayout(name string) *tagLayout {
	return newLayout(name,
		fEnum("type", 4, efgeFunctionTypes),
		fVal("input name", 4), fVal("range name", 4),
		fEnum("Output Modifier", 1, []string{" ", "Add", "Multiply"}),
		fPad("generated_pad8305", 3),
		fVal("Output Modifier Input", 4), fVal("time period", 4),
		fVal("data", tagDataFieldSize))
}

// efgeMaterialParameters is the "material parameters" block of a generator's material.
var efgeMaterialParameters = newLayout("material parameters",
	fVal("parameter name", 4),
	fEnum("parameter type", 4, []string{"bitmap", "real", "int", "bool", "color", "scalar gpu property",
		"color gpu property", "string", "preset"}),
	fRef("bitmap"), fVal("color", 16), fVal("real", 4), fVal("vector", 12), fVal("int/bool", 4),
	fVal("string", tagDataFieldSize),
	fVal("bitmap flags", 2), fVal("bitmap filter mode", 2), fVal("bitmap address mode", 2),
	fVal("bitmap address mode x", 2), fVal("bitmap address mode y", 2),
	fVal("bitmap extern mode", 1), fVal("bitmap min mipmap", 1), fVal("bitmap max mipmap", 1),
	fPad("generated_padea44", 3),
	fVal("bitmap blur and sharpen", 4),
	fFlags("parameter flags", 1, "texture array", "force bitmap clamp", "disabled", "has transform function", "bindless"),
	fPad("generated_pad0425", 3),
	fVal("render phases used", 4), fVal("shader types used", 4),
	fBlock(efgeFunctionLayout("function parameters")),
	fVal("register offset", 2), fVal("register size", 2), fVal("bitmap extern index", 1),
	fPad("generated_pad50da", 3))

// efgePostprocess is the "postprocess definition" block of a generator's material.
var efgePostprocess = newLayout("postprocess definition",
	fBlock(newLayout("textures",
		fRef("bitmap reference"), fVal("render phase mask", 4), fVal("shader stage mask", 4),
		fVal("frame index parameter", 2), fVal("sampler index", 2), fVal("transform register index", 2),
		fVal("bindless parameter register offset", 2), fVal("extern texture mode", 1),
		fVal("extern texture index", 1), fPad("generated_pad0c27", 2), fVal("m_samplerStateView", 8))),
	fVal("textures to clear", 4),
	fBlock(efgeFunctionLayout("functions")),
	fBlock(newLayout("function parameters",
		fVal("function index", 1), fVal("register offset", 1), fVal("parameter group", 1),
		fPad("generated_padfe04", 1), fVal("render phase mask", 4))),
	fBlock(newLayout("extern parameters",
		fVal("extern index", 1), fVal("extern offset", 1), fVal("parameter group", 1),
		fPad("generated_paddcf2", 1), fVal("bindless parameter register offset", 2),
		fPad("generated_pad29a7", 2), fVal("render phase mask", 4))),
	fEnum("alpha blend mode", 1, efgeAlphaBlendModes),
	fFlags("runtime flags", 1, "bindless indices are up to date"),
	fFlags("flags", 2, "has material constant functions", "has texture frame functions",
		"disable atmosphere fog", "material is variable", "has variable material constant functions",
		"has at least one extern texture used", "is alpha clip", "enable_taa_mask", "has damage map",
		"has per placement material constant functions"),
	fBlock(newLayout("material constants", fVal("register", 16))),
	fBlock(newLayout("alternate constants", fVal("register", 16))),
	fVal("materialConstantBuffer", 8), fVal("alternateConstantBuffer", 8),
	fVal("material constant shader stage mask", 4),
	fVal("runtime queryable properties table", 4),
	fVal("alpha clip textureIndex", 1), fVal("alpha clip textureChannel", 1),
	fPad("generated_pad14ce", 2), fVal("alpha clip thresholdIndex", 4))

// efgeGenerators is the "Generators" block: one GPU particle generator per record.
var efgeGenerators = newLayout("Generators",
	fVal("name", 4),
	fFlags("Generator flags", 4, "Disabled for debugging", "Double sided", "Invalid Shaders",
		"Disable Depth Test", "Render With Water"),
	fVal("Bounding radius", 4),
	// struct "actual material?"
	fRef("material shader"), fBlock(efgeMaterialParameters), fBlock(efgePostprocess),
	fVal("physics material name", 4), fVal("physics material name 2", 4),
	fVal("physics material name 3", 4), fVal("physics material name 4", 4),
	fVal("sort offset", 4),
	fEnum("alpha blend mode", 1, efgeAlphaBlendModes),
	fEnum("sort layer", 1, []string{"invalid", "pre-pass", "normal", "post-pass"}),
	fFlags("flags", 1, "converted from shader", "decal post lighting", "runtime generated"),
	fFlags("render flags", 1, "no atmosphere fog", "cull shields", "cull active camo",
		"mask TAA for transparents", "force render velocity for TAA", "render depth info when transparent",
		"disable VRS on platforms that supports it"),
	fVal("taa mask threshold start", 4), fVal("taa mask threshold end", 4),
	// end of the material struct
	fRef("Emitter Particle Asset"), fRef("Emitter Particle Model"),
	fRef("Renderer Particle Asset"), fRef("Renderer Particle Model"),
	fRef("Goal Particle Asset"), fRef("Goal Particle Model"),
	fVal("Shared state size", 2), fVal("Instance state size", 2),
	fVal("Max instance count", 4), fVal("Max lifetime", 4), fVal("Max vertex count per instance", 4),
	fEnum("Primitive topology", 4, nil),
	fPad("generated_pad975f", 4),
	fVal("m_emitterPipelineStates", 8), fVal("m_simulatorPipelineState", 8),
	fVal("m_rendererPipelineStates", 8))

// efgeLayout is the root of a generator system.
var efgeLayout = newLayout(GroupeGenerateur,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
	fRef("parent"),
	fFlags("Generator system flags", 4, "Draw in first person", "Disabled when zoomed",
		"Enabled only when zoomed", "Do not restart when event restarts", "Use weapon barrel marker override",
		"Emitter continues uninterrupted on event loop", "Needs depth for compute shaders",
		"override lod camera distance range", "Kill Instances When Event is Dead",
		"Apply shield to child objects", "Continue when offscreen"),
	fVal("Camera Distance Range Override", 8),
	fBlock(efgeGenerators),
	fPad("generated_pad1988", 4))

// readEfge walks the `efge` tag `tag` against efgeLayout (see readLayout).
func readEfge(tag []byte) (layoutReading, error) { return readLayout(tag, efgeLayout) }

// efgeGenerator is one generator of a generator system: its name (a string id), its material
// shader, the asset and model references of its three particle-model slots, its alpha blend mode
// (an index into efgeAlphaBlendModes) and its primitive topology (a raw value the definition
// does not name).
type efgeGenerator struct {
	Name                    uint32
	Material                effectRef
	Emitter, Renderer, Goal [2]effectRef // asset, model
	AlphaBlend              int
	Topology                uint32
}

// readEfgeGenerators decodes the generators of the `efge` tag `tag`. It refuses (error) a root or
// a generators block whose size does not fit the layout.
func readEfgeGenerators(tag []byte) ([]efgeGenerator, error) {
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return nil, err
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return nil, err
	}
	if _, size := ti.blockAbs(root); size != efgeRootSize {
		return nil, fmt.Errorf("efge root of %d bytes, %d expected", size, efgeRootSize)
	}
	blk, n, err := childBlock(ti, root, efgeLayout.fieldOff(efgeGenerators.Name), efgeGeneratorSize)
	if err != nil || n == 0 {
		return nil, err
	}
	abs, _ := ti.blockAbs(blk)
	g := efgeGenerators
	out := make([]efgeGenerator, 0, n)
	for i := range n {
		r := abs + i*efgeGeneratorSize
		ref := func(name string) effectRef { return readTagRef(ti.tag, r+g.fieldOff(name)) }
		out = append(out, efgeGenerator{
			Name:       uint32(u32(ti.tag, r+g.fieldOff("name"))),
			Material:   ref("material shader"),
			Emitter:    [2]effectRef{ref("Emitter Particle Asset"), ref("Emitter Particle Model")},
			Renderer:   [2]effectRef{ref("Renderer Particle Asset"), ref("Renderer Particle Model")},
			Goal:       [2]effectRef{ref("Goal Particle Asset"), ref("Goal Particle Model")},
			AlphaBlend: int(ti.tag[r+g.fieldOff("alpha blend mode")]),
			Topology:   uint32(u32(ti.tag, r+g.fieldOff("Primitive topology"))),
		})
	}
	return out, nil
}
