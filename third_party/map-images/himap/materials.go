// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/materials.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — materials.go: the layout of the material (`mat `), what a mesh part draws with:
// a material shader (`shdv`), the values the material gives the shader's parameters, the
// postprocess definition the engine binds (textures by slot, constant registers, functions), its
// blend mode and sort layer, and the Forge style it is painted with. materiaux.go and its family
// (couches*.go, emissif.go, decoupe.go...) decode what the viewers draw from a material; this file
// is the census layout, written as data for the walker (taglayout.go): it lists and checks, it
// does not draw anything.
//
// LAYOUT SOURCE (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/"mat .xml",
// https://github.com/Z-15/Halo-Infinite-Tag-Editor/blob/master/Halo-Infinite-Tag-Editor/Tag_Structures/mat%20.xml,
// field sizes from that repository's InfiniteRuntimeTagViewer/Halo/TagObjects/TagLayouts.cs; the
// files carry no license and are not vendored). The definition's material parameters and
// postprocess definition are the same structures as a generator's material (efge.go), field for
// field, so matLayout reuses efgeMaterialParameters and efgePostprocess; the root then carries the
// rest of that material struct (physics material names to taa mask thresholds) and a style info
// block of its own:
//
//	root (0x88 bytes)        +0x10 material shader reference, +0x2c material parameters block
//	                         (0x9c each: +0x00 name, +0x04 type, +0x08 bitmap reference, +0x24
//	                         color, +0x34 real, +0x38 vector, +0x44 int/bool, +0x48 string data,
//	                         +0x80 function parameters, +0x94 register offset), +0x40 postprocess
//	                         definition block (0xa0, alpha blend mode at +0x54), +0x54 physics
//	                         material names, +0x64 sort offset, +0x68 alpha blend mode, +0x69 sort
//	                         layer, +0x6a flags, +0x6b render flags, +0x6c/+0x70 taa mask
//	                         thresholds, +0x74 style info block
//	style info (0x5c)        +0x00 material style reference, +0x1c material style tag reference,
//	                         +0x38 region name, +0x3c base intention, +0x40..+0x54 the six mask
//	                         channel intentions, +0x58 supported layers enum
//
// The offsets agree with what the drawing code reads (materiaux.go: shader +0x10, postprocess
// +0x40, 0xa0 per record, blend mode at +0x54 of it; couches_style.go: parameters +0x2c, 0x9c each,
// style info +0x74, 0x5c each, supported layers at +0x58).
//
// MEASURED (2026-11-21, census_materials_gamefiles_test.go, whole installation: 47832 `mat `,
// 16694 in default + Forge and 31138 only in map or composition modules): the definition fits
// every live tag. Every root is 0x88 bytes, every block present has its record size times its
// count (material parameters 50395 records in 6082 tags, their function parameters 1008 in 222,
// postprocess definitions exactly one per material, textures 521817, material constants 2368645,
// functions and postprocess function parameters 4765 in 1138, extern parameters 106, style info
// 6082), and the tags' struct tables, data-reference tables (56168 entries) and dependency tables
// (549531) hold nothing the layout does not account for. The function parameters of a material
// parameter and the extern parameters, empty in every `efge`, `decs` and `shdv`, are filled here,
// so their record layouts are now checked by the data. One field the definition calls padding
// holds data: the first byte of the style info's generated_pada41a (+0x59) is 1 on 24 records and
// 0 on 6058; its other two bytes are the 0xbc fill. Every other padding field is zero or the fill,
// and no flag bit or enum value past the definition's names is set. The root's alpha blend mode
// equals the postprocess's on every material.
//
// CHECKED, STAYS UNNAMED (2026-11-21): the byte is 1 only on materials whose "Number of Supported
// Layers For Material Shader" is Supports4Layers or Supports7Layers, never Supports1Layer or
// Supports0Layers (a necessary condition over all 24 records, not a name); region name, base
// intention, and the material style/style tag references vary across the 24 with no further value
// in common (one group of 14 shares a style and style tag, but not every record does). Z-15's
// definition (Tag_Structures/"mat .xml") names this field "generated_pada41a" too: no community
// name exists either.
package himap

// Sizes the census checks the transcribed layout against (see the header).
const (
	matRootSize      = 0x88
	matStyleInfoSize = 0x5c
)

// matSupportedLayers are the values of the style info's "Number of Supported Layers For Material
// Shader" enum, in definition order.
var matSupportedLayers = []string{"Supports1Layer", "Supports4Layers", "Supports7Layers", "Supports0Layers"}

// matStyleInfo is the "style info" block: the Forge style a material is painted with, its region
// and the intention of each mask channel (string ids).
var matStyleInfo = newLayout("style info",
	fRef("material style"), fRef("material style tag"),
	fVal("region name", 4), fVal("base intention", 4),
	fVal("mask 0 red channel intention", 4), fVal("mask 0 green channel intention", 4),
	fVal("mask 0 blue channel intention", 4), fVal("mask 1 red channel intention", 4),
	fVal("mask 1 green channel intention", 4), fVal("mask 1 blue channel intention", 4),
	fEnum("Number of Supported Layers For Material Shader", 1, matSupportedLayers),
	fPad("generated_pada41a", 3))

// matLayout is the root of a material.
var matLayout = newLayout(GroupeMateriau,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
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
	fBlock(matStyleInfo))

// readMaterialTag walks the `mat ` tag `tag` against matLayout and checks its data-reference and
// dependency tables against it (readShaderTag, which is not specific to shaders). It fails only
// when the tag header does not parse or the root is not matRootSize bytes.
func readMaterialTag(tag []byte) (layoutReading, shaderTables, error) {
	return readShaderTag(tag, matLayout)
}

// materialParam is one record of a material's "material parameters" block: the parameter's name
// (a 32-bit hash, the same name the shader declares), its type (an index into the "parameter type"
// enum of efgeMaterialParameters), the bitmap it binds (nullGlobalID for none), its flags and its
// register offset (for a texture, its slot in the postprocess textures; LitParametresShader's byte).
type materialParam struct {
	Name, Type uint32
	Bitmap     uint32
	Flags      uint8
	Register   int
}

// readMaterialParams decodes the material parameters block whose tag block field sits at byte
// fieldOff of data block blk: a `mat ` root (matLayout's "material parameters"), or a `shdv` root,
// which declares its parameters in the same structure (shdvChampParametres). A block whose size is
// not its count times 0x9c is an error (childBlock).
func readMaterialParams(ti tagInfo, blk, fieldOff int) ([]materialParam, error) {
	l := efgeMaterialParameters
	sub, n, err := childBlock(ti, blk, fieldOff, l.Size)
	if err != nil || n == 0 {
		return nil, err
	}
	abs, _ := ti.blockAbs(sub)
	out := make([]materialParam, 0, n)
	for i := range n {
		r := abs + i*l.Size
		out = append(out, materialParam{
			Name:     uint32(u32(ti.tag, r+l.fieldOff("parameter name"))),
			Type:     uint32(u32(ti.tag, r+l.fieldOff("parameter type"))),
			Bitmap:   readTagRef(ti.tag, r+l.fieldOff("bitmap")).ID,
			Flags:    ti.tag[r+l.fieldOff("parameter flags")],
			Register: int(u16(ti.tag, r+l.fieldOff("register offset"))),
		})
	}
	return out, nil
}
