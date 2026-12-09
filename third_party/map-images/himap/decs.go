// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/decs.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — decs.go: the decal system (`decs`), the effect part that stamps decals (scorch
// marks, bullet holes, splats) on the surfaces around it. A decal system is a list of decals, each
// up to four bitmaps (albedo, normal, control, emissive) drawn by a material with a decal blend mode
// over a size range (radius bounds), clipped by a clamp and a cull angle; the system picks one of
// them, optionally at a random rotation (read from the field names, and from the blend modes the
// data uses, all of them decal modes or additive). A census reader: it walks the layout and lists
// what it finds, it does not draw anything.
//
// LAYOUT SOURCE (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/decs.xml,
// https://github.com/Z-15/Halo-Infinite-Tag-Editor/blob/master/Halo-Infinite-Tag-Editor/Tag_Structures/decs.xml,
// field sizes from that repository's InfiniteRuntimeTagViewer/Halo/TagObjects/TagLayouts.cs; the
// files carry no license and are not vendored). Gamergotten/Infinite-runtime-tagviewer,
// Plugins/decs.xml, is the same definition; no newer public one was found (2026-11-21). That
// definition is out of date for the installed build: it sums to a 0x40-byte root and a 0x100-byte
// decal, and every live root is 0x58 bytes and every live decal 0x108.
//
// MEASURED (2026-11-21, every `decs` of the default and Forge modules, 432 tags, 529 decals; the
// tags' own struct tables, data-reference tables and dependency tables, and the values at each
// offset over all records). decsLayout below is the definition with two changes, both measured:
//
//		root (0x58 bytes)   +0x10 flags, +0x14 material shader fade time, +0x18 a data field (0x18
//		                    bytes) the definition lacks, +0x30 random sprite index bounds, +0x34 decals
//		                    block, +0x48 runtime max radius, +0x4c pad, +0x50 decalDefinitionConstants
//		decal (0x108 bytes) +0x00/+0x1c/+0x38/+0x54 albedo/normal/control/emissive bitmap references,
//		                    +0x70 decal name, +0x74 flags, +0x78 the material struct as in efge.go
//		                    (shader reference, +0x94 material parameters block, +0xa8 postprocess
//		                    definition block, ... +0xd8 taa mask threshold end), +0xdc radius bounds,
//		                    +0xe4/+0xe8/+0xec three 4-byte fields the definition lacks, +0xf0 clamp
//		                    angle, +0xf4 cull angle, +0xf8 depth bias, +0xfc runtime bitmap aspect,
//		                    +0x100 m_pipelineStates
//
//	  - Root, +0x18: the data-reference table holds exactly one entry for every root, at +0x18, so a
//	    0x18-byte data field sits there; the fields around it keep the definition's order (flags 0, 1
//	    or 2 = random rotation / force planar; fade times 0 to 55; sprite bounds (0,0), (0,1), (0,3);
//	    the struct table puts the decals block at +0x34 in all 432). Its data (52 bytes in every tag)
//	    reads as a game function (emissif_fonctions.go), so it is a function the definition does not
//	    have; nothing names it, so it is a blind spot. The definition's "Decal bucket sharing" is an
//	    explanation (no bytes) beside it.
//	      CHECKED, STAYS UNNAMED (2026-11-21): the "Decal bucket sharing" explanation cannot be this
//	      field's name — Z-15's TagLayouts.cs gives field type "_36" (which this XML element is) a
//	      size of 0: it is a floating comment, not a reservation of these 52 bytes. The function
//	      itself (type 8, output 0 to 1) is byte-for-byte identical on every one of the 432 systems,
//	      so there is no per-tag variation left to correlate against the fields around it (fade time
//	      does vary, 0 to 55). Stays unnamed.
//	  - Decal, +0xe4..+0xef: twelve bytes the definition lacks, read as floats 0, 0 and 1 in every
//	    record (one 3-vector (0,0,1) is possible; not measured; also constant, so also nothing to
//	    correlate against). The definition's 4-byte pad before
//	    m_pipelineStates is gone: it aligned the 8-byte field, which the twelve bytes now align. The
//	    fields after them fit their names on every record: clamp angle 0 to 75, cull angle 85 to 180
//	    (degrees, read from the values), depth bias 0.001 to 0.2, aspect 1; fields before them keep
//	    the definition's offsets (the struct table puts material parameters at +0x94 and the
//	    postprocess definition at +0xa8 of all 529 decals; the alpha blend mode is a decal mode on
//	    520 decals and additive on 9; the radius lower bound never exceeds the upper, and the root's
//	    runtime max radius equals the largest upper bound of its decals in all 432 tags).
//	  - The decal's material carries its own "flags" byte; it is named "material flags" here so its
//	    path differs from the decal's "flags".
//	  - Nested records match the definition (struct table sizes, every record): postprocess
//	    definition 0xa0, textures 0x38, functions 0x30 (data at +0x18), function parameters 0x08,
//	    material constants 0x10. Material parameters, extern parameters and alternate constants are
//	    empty in every tag, so their record layouts are not checked by the data.
//
// The census (census_decs_gamefiles_test.go) checks the whole installation against this layout:
// 432 tags (none outside the default and Forge modules), 529 decals, every block, data reference
// (438) and dependency (1696) accounted for, 0 unknowns, 0 dangling. References: bitmaps 1885
// (530 distinct; albedo on 527 decals, normal 299, control 77, emissive 23), material shaders 529
// (`shdv`, 25 distinct). Two blind spots hold data: the root function (all 432) and the decal's
// +0xec (1.0 on all 529); +0xe4 and +0xe8 are zero in every record.
package himap

import "fmt"

// GroupeSystemeDecals is the group of a decal system.
const GroupeSystemeDecals = "decs"

// Sizes the census checks the transcribed layout against (see the header).
const (
	decsRootSize  = 0x58
	decsDecalSize = 0x108
)

// decsBitmapSlots are the names of a decal's four bitmap references, in layout order.
var decsBitmapSlots = []string{"albedo bitmap reference", "normal bitmap reference",
	"control bitmap reference", "emissive bitmap reference"}

// decsRootFunction names the root's data field the definition lacks (a blind spot: unnamedField).
const decsRootFunction = "unknown function data (not in the definition)"

// decsMaterial is the material struct of a decal (0x64 bytes), the same definition as the
// material of an efge generator (efge.go), whose two blocks it shares.
func decsMaterial() [][]layoutField {
	return [][]layoutField{
		fRef("material shader"), fBlock(efgeMaterialParameters), fBlock(efgePostprocess),
		fVal("physics material name", 4), fVal("physics material name 2", 4),
		fVal("physics material name 3", 4), fVal("physics material name 4", 4),
		fVal("sort offset", 4),
		fEnum("alpha blend mode", 1, efgeAlphaBlendModes),
		fEnum("sort layer", 1, []string{"invalid", "pre-pass", "normal", "post-pass"}),
		fFlags("material flags", 1, "converted from shader", "decal post lighting", "runtime generated"),
		fFlags("render flags", 1, "no atmosphere fog", "cull shields", "cull active camo",
			"mask TAA for transparents", "force render velocity for TAA", "render depth info when transparent",
			"disable VRS on platforms that supports it"),
		fVal("taa mask threshold start", 4), fVal("taa mask threshold end", 4),
	}
}

// decsDecals is the "decals" block: one decal per record.
var decsDecals = newLayout("decals", append(append([][]layoutField{
	fRef(decsBitmapSlots[0]), fRef(decsBitmapSlots[1]), fRef(decsBitmapSlots[2]), fRef(decsBitmapSlots[3]),
	fVal("decal name", 4),
	fFlags("flags", 4, "render in transparents pass", "use team color"),
}, decsMaterial()...),
	fVal("radius", 8),
	fPad("unknown +0xe4 (not in the definition)", 4),
	fPad("unknown +0xe8 (not in the definition)", 4),
	fPad("unknown +0xec (not in the definition)", 4),
	fVal("clamp angle", 4), fVal("cull angle", 4), fVal("depth bias", 4), fVal("runtime bitmap aspect", 4),
	fVal("m_pipelineStates", 8))...)

// decsLayout is the root of a decal system.
var decsLayout = newLayout(GroupeSystemeDecals,
	fVal("vtable space", 8), fVal("global tag ID", 4), fVal("local tag handle", 4),
	fFlags("flags", 4, "random rotation", "force planar"),
	fVal("material shader fade time", 4),
	fPad(decsRootFunction, tagDataFieldSize),
	fVal("random sprite index bounds", 4),
	fBlock(decsDecals),
	fVal("runtime max radius", 4),
	fPad("generated_pad2745", 4),
	fVal("decalDefinitionConstants", 8))

// decsTables is what a decal system's own tables hold beyond the walk: the bytes of the root's
// function data (nil without one), the table entries looked at, and the misfits (a data reference
// in a data block the layout does not reach or at an offset that is no data field of its record,
// a dependency no reference of the layout names).
type decsTables struct {
	RootFunction   []byte
	DataRefs, Deps int
	Bad            []string
}

// readDecs walks the `decs` tag `tag` against decsLayout (see readLayout) and checks its
// data-reference and dependency tables against the layout. It fails only as readLayout does.
func readDecs(tag []byte) (layoutReading, decsTables, error) {
	rd, err := readLayout(tag, decsLayout)
	if err != nil {
		return rd, decsTables{}, err
	}
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return rd, decsTables{}, err
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return rd, decsTables{}, err
	}
	blocks := map[int]*tagLayout{}
	mapLayoutBlocks(ti, root, 1, decsLayout, blocks)
	var tb decsTables
	tb.checkData(ti, root, blocks)
	tb.checkDeps(ti, rd.Refs)
	return rd, tb, nil
}

// mapLayoutBlocks records, for data block blk (n records of l) and every non-empty block below
// it that fits the layout, which layout its records follow. Blocks that do not fit are left out
// (the walk already names them).
func mapLayoutBlocks(ti tagInfo, blk, n int, l *tagLayout, out map[int]*tagLayout) {
	out[blk] = l
	for r := range n {
		for _, f := range l.Fields {
			if f.Kind != kindBlock {
				continue
			}
			if sub, cn, err := childBlock(ti, blk, r*l.Size+f.Off, f.Block.Size); err == nil && cn > 0 {
				mapLayoutBlocks(ti, sub, cn, f.Block, out)
			}
		}
	}
}

// isDataField reports whether f is a data field: a value or blind spot of the data field's size
// (no other field of the layouts this file uses has that size).
func isDataField(f layoutField) bool {
	return f.Size == tagDataFieldSize && (f.Kind == kindValue || f.Kind == kindBlank)
}

// checkData checks every entry of the data-reference table (0x14 bytes: +0x08 target data block,
// +0x0c owner data block, +0x10 field offset in the owner) against the layout of its owner, and
// keeps the root function's bytes.
func (tb *decsTables) checkData(ti tagInfo, root int, blocks map[int]*tagLayout) {
	tab := ti.structTab + ti.structs*structEntrySize
	fnOff := decsLayout.fieldOff(decsRootFunction)
	for i := range ti.dataRefs {
		e := tab + i*0x14
		if e+0x14 > len(ti.tag) {
			tb.Bad = append(tb.Bad, fmt.Sprintf("data reference %d outside the tag", i))
			continue
		}
		tb.DataRefs++
		owner, off, target := i32(ti.tag, e+0x0c), u32(ti.tag, e+0x10), i32(ti.tag, e+0x08)
		l := blocks[owner]
		if l == nil {
			tb.Bad = append(tb.Bad, fmt.Sprintf("data reference %d in data block %d, which the layout does not reach", i, owner))
			continue
		}
		if !layoutHasDataAt(l, off%l.Size) {
			tb.Bad = append(tb.Bad, fmt.Sprintf("data reference %d at %s +%#x, no data field there", i, l.Name, off%l.Size))
			continue
		}
		if owner == root && off == fnOff && target >= 0 && target < ti.dataBlocks {
			if abs, size := ti.blockAbsSection(target); abs >= 0 && abs+size <= len(ti.tag) {
				tb.RootFunction = ti.tag[abs : abs+size]
			}
		}
	}
}

// layoutHasDataAt reports whether l has a data field at offset off.
func layoutHasDataAt(l *tagLayout, off int) bool {
	for _, f := range l.Fields {
		if f.Off == off && isDataField(f) {
			return true
		}
	}
	return false
}

// checkDeps records in Bad each entry of the dependency table (GlobalID at +0x10 of each entry)
// that no reference of the layout names: a reference the layout misses.
func (tb *decsTables) checkDeps(ti tagInfo, refs []layoutRef) {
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

// decsDecal is one decal of a decal system: its name (a string id), its four bitmaps
// (decsBitmapSlots order), its material shader, alpha blend mode (an index into
// efgeAlphaBlendModes), radius bounds and clamp and cull angles.
type decsDecal struct {
	Name                  uint32
	Bitmaps               [4]effectRef
	Material              effectRef
	AlphaBlend            int
	RadiusMin, RadiusMax  float64
	ClampAngle, CullAngle float64
}

// decsSystem is a decal system's root values and its decals.
type decsSystem struct {
	Flags            uint32
	FadeTime         float64
	SpriteBounds     [2]int16
	RuntimeMaxRadius float64
	Decals           []decsDecal
}

// readDecsSystem decodes the root values and the decals of the `decs` tag `tag`. It refuses
// (error) a root or a decals block whose size does not fit the layout.
func readDecsSystem(tag []byte) (decsSystem, error) {
	var out decsSystem
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return out, err
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return out, err
	}
	abs, size := ti.blockAbs(root)
	if size != decsRootSize {
		return out, fmt.Errorf("decs root of %d bytes, %d expected", size, decsRootSize)
	}
	l := decsLayout
	out.Flags = uint32(u32(tag, abs+l.fieldOff("flags")))
	out.FadeTime = f32(tag, abs+l.fieldOff("material shader fade time"))
	sb := abs + l.fieldOff("random sprite index bounds")
	out.SpriteBounds = [2]int16{int16(u16(tag, sb)), int16(u16(tag, sb+2))}
	out.RuntimeMaxRadius = f32(tag, abs+l.fieldOff("runtime max radius"))
	blk, n, err := childBlock(ti, root, l.fieldOff(decsDecals.Name), decsDecalSize)
	if err != nil || n == 0 {
		return out, err
	}
	dAbs, _ := ti.blockAbs(blk)
	for i := range n {
		out.Decals = append(out.Decals, readDecsDecal(tag, dAbs+i*decsDecalSize))
	}
	return out, nil
}

// readDecsDecal reads the decal record at absolute offset r.
func readDecsDecal(tag []byte, r int) decsDecal {
	d := decsDecals
	var out decsDecal
	for k, s := range decsBitmapSlots {
		out.Bitmaps[k] = readTagRef(tag, r+d.fieldOff(s))
	}
	out.Name = uint32(u32(tag, r+d.fieldOff("decal name")))
	out.Material = readTagRef(tag, r+d.fieldOff("material shader"))
	out.AlphaBlend = int(tag[r+d.fieldOff("alpha blend mode")])
	out.RadiusMin = f32(tag, r+d.fieldOff("radius"))
	out.RadiusMax = f32(tag, r+d.fieldOff("radius")+4)
	out.ClampAngle = f32(tag, r+d.fieldOff("clamp angle"))
	out.CullAngle = f32(tag, r+d.fieldOff("cull angle"))
	return out
}
