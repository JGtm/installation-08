// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/shaders.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — shaders.go: material shaders (`shdv`) and the shader bytecode tags (`shbc`) they
// reference. A `shdv` holds no bytecode: it is a list of shader groups (one per entry point and
// vertex type, read from the field names), each a list of `shbc` references plus a root signature
// (`shrs`), and the material parameters the shader exposes. A `shbc` holds one DXBC container, the
// compiled program of one stage. A census reader: it walks the layouts, opens the containers and
// lists what it finds; it does not compile, run or draw anything.
//
// LAYOUT SOURCE (community definitions Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/shdv.xml and
// shbc.xml, https://github.com/Z-15/Halo-Infinite-Tag-Editor/tree/master/Halo-Infinite-Tag-Editor/Tag_Structures,
// field sizes from that repository's InfiniteRuntimeTagViewer/Halo/TagObjects/TagLayouts.cs; the
// files carry no license and are not vendored). shdvLayout and shbcLayout transcribe them field by
// field; offsets are the walked sums of the sizes and every block size is checked on every read:
//
//	shdv root (0xa8)        +0x10 flags (31 named bits), +0x14 compiler flags (5), +0x18 shader
//	                        groups block, +0x2c material parameters block (efge.go's), +0x40
//	                        parameter binding data, +0x58/+0x6c/+0x80 emitter/renderer/simulator
//	                        property names blocks, +0x98 runtime pointer
//	shader group (0x48)     +0x00 shaders block, +0x14 root signature reference, +0x30 entrypoint
//	                        index, +0x31 vertex type, +0x32 platform marker, +0x34 shader reference
//	                        type offsets, +0x38 entrypoint name, +0x40 m_shaderPipeline
//	shader (0x1c)           +0x00 shader bytecode reference
//	shbc root (0x50)        +0x10 shaderBytecodeData (the DXBC container), +0x28 IA parameters block
//	                        (0x22 each: semantic name string, semantic index), +0x40 runtime
//	                        bytecode data hash, +0x48 platform marker, +0x4c instruction count,
//	                        +0x4e texture reads
//
// MEASURED (2026-11-21, census_shaders_gamefiles_test.go, whole installation: 2856 `shdv`, 1679 in
// default + Forge and 1177 only in map or composition modules; 24723 `shbc`, all in default +
// Forge): both layouts fit every live tag (every block at its record size, every struct-table
// block, data reference and dependency accounted for), and every padding field holds zero or the
// 0xbc fill, so no unnamed field is in use. The material parameters' nested function parameters
// and the simulator property names (6 records in one tag) are nearly or wholly empty, so their
// record layouts are barely checked by the data. A `shdv` holds 109513 shader groups and 209949
// bytecode references in all; every one resolves to a `shbc` (24723 distinct: every `shbc` is
// referenced), and the root signatures to 2 distinct `shrs`. The container is always the data
// block of shaderBytecodeData, its declared size is that block's size, and the tag holds no other
// "DXBC". A `shbc`'s IA parameters block is filled on 55 tags only.
//
// DXBC CONTAINER (public format: DirectX Shader Compiler, include/dxc/DxilContainer/DxilContainer.h):
// "DXBC", a 16-byte hash, version u16 major/minor, total size u32 at +24, chunk count u32 at +28,
// then the chunk offsets (u32 each, from the container's start); each chunk is a fourCC, a u32 size
// and its data. Every container of the game holds DXIL (shader model 6) and no RDEF: the program
// header (first u32 of the DXIL and STAT chunks: minor in bits 0-3, major in 4-7, stage in 16-31)
// gives the stage, and the constant buffer names come from the STAT chunk's bitcode metadata
// (shaders_dxil.go). SHEX/SHDR (shader model 4/5) would carry the same version token layout.
package himap

import (
	"bytes"
	"fmt"
)

// Groups of the shader tags.
const (
	GroupeShaderBytecode = "shbc"
	GroupeRootSignature  = "shrs"
)

// Sizes the census checks the transcribed layouts against (see the header).
const (
	shdvRootSize   = 0xa8
	shdvGroupSize  = 0x48
	shdvShaderSize = 0x1c
	shbcRootSize   = 0x50
	shbcIASize     = 0x22
)

// shdvFlagNames are the names of the shdv root flag bits, in definition order.
var shdvFlagNames = []string{"is_distortion", "is_decal", "is_water", "is_hologram", "is_wireframe_hologram",
	"SupportsForgeCoatingCustomization", "is_alpha_clip", "is_explicit_shader", "uses_fade_time", "is_hologram_lofi",
	"custom_deformer", "has_compute", "is_shield_generator", "is_olympus_effect_lighting", "is_skinned_tree",
	"is_static_branching_shader", "generator_uses_depth_buffer", "has_subsurface_scattering",
	"transparent_requires_scene_color", "uses_point_input_patch", "supports_packed_ovt", "uses_deferred_shading",
	"is_decorator", "is_foliage", "is_composited_card", "is_low_res_lighting_eligible",
	"is_high_res_lighting_eligible", "is_two_sided_shader", "decorator_requires_zpp", "uses_terrain_sampling",
	"decal_use_uav_normal"}

// shdvCompilerFlagNames are the names of the shdv compiler flag bits.
var shdvCompilerFlagNames = []string{"validation", "debug", "deoptimize", "generate_pdbs", "iteration"}

// shdvShaders is a shader group's "shaders" block: one bytecode reference per record.
var shdvShaders = newLayout("shaders", fRef("shader bytecode"))

// shdvGroups is the "shader groups" block. Its byte integers have no names for their values, so
// they are tallied as enums without names.
var shdvGroups = newLayout("shader groups",
	fBlock(shdvShaders), fRef("root signature"),
	fEnum("entrypoint index", 1, nil), fEnum("vertex type", 1, nil), fEnum("platform marker", 1, nil),
	fPad("generated_pad3c24", 1),
	fVal("shader reference type offsets", 4), fVal("entrypoint name", 4),
	fPad("generated_pad5605", 4), fVal("m_shaderPipeline", 8))

// shdvPropertyNames is one of the three property-name blocks of a shdv.
func shdvPropertyNames(name string) *tagLayout { return newLayout(name, fVal("name", 4)) }

// shdvLayout is the root of a material shader.
var shdvLayout = newLayout(GroupeShader,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
	fFlags("flags", 4, shdvFlagNames...), fFlags("compiler flags", 4, shdvCompilerFlagNames...),
	fBlock(shdvGroups), fBlock(efgeMaterialParameters),
	fVal("parameter binding data", tagDataFieldSize),
	fBlock(shdvPropertyNames("emitter property names")), fBlock(shdvPropertyNames("renderer property names")),
	fBlock(shdvPropertyNames("simulator property names")),
	fPad("generated_pad13ee", 4), fVal("runtime pointer", 8), fPad("pad", 4), fPad("generated_pad60a3", 4))

// shbcIAParameters is the "IA parameters" block of a shbc: the input-assembler semantics.
var shbcIAParameters = newLayout("IA parameters", fVal("semantic name", 32), fVal("semantic index", 2))

// shbcBytecodeField names the data field holding the container.
const shbcBytecodeField = "shaderBytecodeData"

// shbcLayout is the root of a shader bytecode tag.
var shbcLayout = newLayout(GroupeShaderBytecode,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
	fVal(shbcBytecodeField, tagDataFieldSize), fBlock(shbcIAParameters),
	fPad("generated_padbcac", 4), fVal("runtimeBytecodeDataHash", 8),
	fEnum("platform marker", 4, nil), fVal("instruction count", 2), fVal("texture reads", 2))

// shaderTables is what a shader tag's own tables hold beyond the walk: the bytes of each data field
// of the root (by field offset), the table entries looked at, and the misfits (a data reference in
// a data block the layout does not reach or at an offset that is no data field of its record, a
// dependency no reference of the layout names).
type shaderTables struct {
	RootData       map[int][]byte
	DataRefs, Deps int
	Bad            []string
}

// readShaderTag walks `tag` against `root` (readLayout) and checks its data-reference and
// dependency tables against the layout. It fails only as readLayout does.
func readShaderTag(tag []byte, root *tagLayout) (layoutReading, shaderTables, error) {
	rd, err := readLayout(tag, root)
	if err != nil {
		return rd, shaderTables{}, err
	}
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return rd, shaderTables{}, err
	}
	rootIdx, err := ti.rootBlockIndex()
	if err != nil {
		return rd, shaderTables{}, err
	}
	blocks := map[int]*tagLayout{}
	mapLayoutBlocks(ti, rootIdx, 1, root, blocks)
	tb := shaderTables{RootData: ti.donneesDuChamp(rootIdx)}
	tb.checkData(ti, blocks)
	tb.checkDeps(ti, rd.Refs)
	return rd, tb, nil
}

// checkData checks every entry of the data-reference table (0x14 bytes: +0x0c owner data block,
// +0x10 field offset in the owner) against the layout of its owner.
func (tb *shaderTables) checkData(ti tagInfo, blocks map[int]*tagLayout) {
	tab := ti.structTab + ti.structs*structEntrySize
	for i := range ti.dataRefs {
		e := tab + i*0x14
		if e+0x14 > len(ti.tag) {
			tb.Bad = append(tb.Bad, fmt.Sprintf("data reference %d outside the tag", i))
			continue
		}
		tb.DataRefs++
		owner, off := i32(ti.tag, e+0x0c), u32(ti.tag, e+0x10)
		l := blocks[owner]
		switch {
		case l == nil:
			tb.Bad = append(tb.Bad, fmt.Sprintf("data reference %d in data block %d, which the layout does not reach", i, owner))
		case !layoutHasDataAt(l, off%l.Size):
			tb.Bad = append(tb.Bad, fmt.Sprintf("data reference %d at %s +%#x, no data field there", i, l.Name, off%l.Size))
		}
	}
}

// checkDeps records in Bad each entry of the dependency table (GlobalID at +0x10 of each entry)
// that no reference of the layout names.
func (tb *shaderTables) checkDeps(ti tagInfo, refs []layoutRef) {
	named := map[uint32]bool{}
	for _, r := range refs {
		named[r.ID] = true
	}
	tab := ti.blockTab - ti.deps*depEntrySize
	for i := range ti.deps {
		e := tab + i*depEntrySize
		if e < 0 || e+depEntrySize > len(ti.tag) {
			tb.Bad = append(tb.Bad, fmt.Sprintf("dependency %d outside the tag", i))
			continue
		}
		tb.Deps++
		if id := uint32(u32(ti.tag, e+0x10)); !named[id] {
			tb.Bad = append(tb.Bad, fmt.Sprintf("dependency %d (%08x %q) named by no reference of the layout",
				i, id, groupeInverse(ti.tag[e:e+4])))
		}
	}
}

// dxbcMagic opens a DXBC container.
var dxbcMagic = []byte("DXBC")

// Offsets and bounds of the DXBC container header.
const (
	dxbcOffVersion    = 20
	dxbcOffTotalSize  = 24
	dxbcOffChunkCount = 28
	dxbcHeaderSize    = 32
	dxbcChunkHeader   = 8
	// dxbcChunkCountMax bounds the chunk count, against a misread header.
	dxbcChunkCountMax = 64
)

// dxbcChunk is one chunk of a container: its fourCC and its data (header excluded).
type dxbcChunk struct {
	Kind string
	Data []byte
}

// dxbcContainer is a parsed container: its version and its chunks in table order.
type dxbcContainer struct {
	Major, Minor int
	Chunks       []dxbcChunk
}

// chunk returns the data of the first chunk of kind k, nil without one.
func (c dxbcContainer) chunk(k string) []byte {
	for _, ch := range c.Chunks {
		if ch.Kind == k {
			return ch.Data
		}
	}
	return nil
}

// parseDXBC parses the container `b`, which must be exactly the container: the declared total size
// must be len(b), and every chunk of the table must lie inside it after the table.
func parseDXBC(b []byte) (dxbcContainer, error) {
	var c dxbcContainer
	if len(b) < dxbcHeaderSize || !bytes.Equal(b[:4], dxbcMagic) {
		return c, fmt.Errorf("no DXBC header (%d bytes)", len(b))
	}
	if size := u32(b, dxbcOffTotalSize); size != len(b) {
		return c, fmt.Errorf("declared size %d, %d bytes of data", size, len(b))
	}
	c.Major, c.Minor = int(u16(b, dxbcOffVersion)), int(u16(b, dxbcOffVersion+2))
	n := u32(b, dxbcOffChunkCount)
	tableEnd := dxbcHeaderSize + 4*n
	if n > dxbcChunkCountMax || tableEnd > len(b) {
		return c, fmt.Errorf("chunk count %d does not fit", n)
	}
	for i := range n {
		off := u32(b, dxbcHeaderSize+4*i)
		if off < tableEnd || off+dxbcChunkHeader > len(b) {
			return c, fmt.Errorf("chunk %d at %#x outside the container", i, off)
		}
		size := u32(b, off+4)
		if off+dxbcChunkHeader+size > len(b) {
			return c, fmt.Errorf("chunk %d %q of %d bytes past the container's end", i, b[off:off+4], size)
		}
		c.Chunks = append(c.Chunks, dxbcChunk{Kind: string(b[off : off+4]), Data: b[off+dxbcChunkHeader : off+dxbcChunkHeader+size]})
	}
	return c, nil
}

// dxbcStages names the program kinds of the version token / DXIL program header (bits 16-31), in
// value order (D3D12_SHADER_VERSION_TYPE, DXIL::ShaderKind).
var dxbcStages = []string{"pixel", "vertex", "geometry", "hull", "domain", "compute", "library",
	"raygeneration", "intersection", "anyhit", "closesthit", "miss", "callable", "mesh", "amplification"}

// shaderProgram is what the census reads of one container: the bytecode kind (the chunk holding
// the program: DXIL, SHEX or SHDR), the stage and shader model from its program header, and, for
// DXIL, what its reflection metadata says (shaders_dxil.go).
type shaderProgram struct {
	Bytecode     string
	Stage        string
	Major, Minor int
	Meta         dxilModuleInfo
}

// readShaderProgram reads the program of container c. It fails when no chunk holds a program, the
// program header does not read, or the DXIL reflection metadata does not parse.
func readShaderProgram(c dxbcContainer) (shaderProgram, error) {
	var p shaderProgram
	var prog []byte
	for _, k := range []string{"DXIL", "SHEX", "SHDR"} {
		if prog = c.chunk(k); prog != nil {
			p.Bytecode = k
			break
		}
	}
	if prog == nil {
		return p, fmt.Errorf("no DXIL, SHEX or SHDR chunk")
	}
	if len(prog) < 4 {
		return p, fmt.Errorf("%s chunk of %d bytes", p.Bytecode, len(prog))
	}
	v := uint32(u32(prog, 0))
	p.Minor, p.Major = int(v&0xf), int(v>>4&0xf)
	if k := int(v >> 16); k < len(dxbcStages) {
		p.Stage = dxbcStages[k]
	} else {
		p.Stage = fmt.Sprintf("kind %d", k)
	}
	if p.Bytecode != "DXIL" {
		return p, nil
	}
	refl := c.chunk("STAT")
	if refl == nil {
		refl = prog
	}
	meta, err := readDxilModuleInfo(refl)
	if err != nil {
		return p, fmt.Errorf("reflection metadata: %w", err)
	}
	p.Meta = meta
	return p, nil
}

// shbcContainer returns the container of a `shbc`: the data of its shaderBytecodeData field, and
// the number of DXBC magics in the whole tag (exactly one where the data holds the container).
func shbcContainer(tag []byte, tb shaderTables) ([]byte, int) {
	return tb.RootData[shbcLayout.fieldOff(shbcBytecodeField)], bytes.Count(tag, dxbcMagic)
}
