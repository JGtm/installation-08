// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's tag.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"fmt"
	"sort"
)

// A decompressed tag starts with a header that holds three tables: dependencies, data blocks and
// structs. The header does not say where it ends; the pair (headerSize, dataSize) that does is
// found by scanning a small window and keeping the positions whose sum is the tag's length.

// tagInfo locates the tables of one candidate header.
type tagInfo struct {
	tag        []byte
	headerSize int
	// dataSize is the size of the tag data section, which precedes the resource data section
	// (see blockAbsSection).
	dataSize   int
	deps       int
	dataBlocks int
	structs    int
	blockTab   int
	structTab  int
}

// Header scan bounds and table entry sizes.
const (
	tagHeaderScanFrom = 0x28
	tagHeaderScanTo   = 0x80
	depEntrySize      = 0x18
	blockEntrySize    = 0x10
	structEntrySize   = 0x20
	// tagBlockCountOffset: the element count (u32) of an inline TagBlock field, after its 16-byte
	// pointer.
	tagBlockCountOffset = 16
)

// tagCandidates lists the plausible positions of the (headerSize, dataSize) pair. The sum is the
// tag's length, possibly plus a third section. Ambiguity is settled downstream by structural
// validation (bestTagInfo).
func tagCandidates(tag []byte) []tagInfo {
	var out []tagInfo
	for _, withThird := range []bool{false, true} {
		for H := tagHeaderScanFrom; H <= tagHeaderScanTo && H+12 <= len(tag); H += 4 {
			hs, ds := u32(tag, H), u32(tag, H+4)
			if hs <= 0 || ds <= 0 || hs >= len(tag) {
				continue
			}
			sum := hs + ds
			if withThird {
				rs := u32(tag, H+8)
				if rs <= 0 {
					continue
				}
				sum += rs
			}
			if sum != len(tag) {
				continue
			}
			ti := tagInfo{
				tag:        tag,
				headerSize: hs,
				dataSize:   ds,
				deps:       u32(tag, H-0x20),
				dataBlocks: u32(tag, H-0x1C),
				structs:    u32(tag, H-0x18),
			}
			ti.blockTab = H + 0x18 + ti.deps*depEntrySize
			ti.structTab = ti.blockTab + ti.dataBlocks*blockEntrySize
			if ti.structs <= 0 || ti.dataBlocks <= 0 || ti.deps < 0 ||
				ti.structTab+ti.structs*structEntrySize > len(tag) {
				continue
			}
			out = append(out, ti)
		}
	}
	return out
}

// dependency is one entry of a tag's dependency table.
type dependency struct {
	group string
	id    uint32
}

// TagDependency is one entry of a tag's dependency table: the group it references (four
// characters, such as "bloc" or "scen") and the GlobalID.
type TagDependency struct {
	Group string
	ID    uint32
}

// TagDependencies returns the dependencies of the decompressed tag `tag` (group and GlobalID), in
// table order; an empty table gives nil.
func TagDependencies(tag []byte) ([]TagDependency, error) {
	ti, err := bestTagInfo(tag)
	if err != nil {
		return nil, err
	}
	deps := ti.dependencies()
	if len(deps) == 0 {
		return nil, nil
	}
	out := make([]TagDependency, len(deps))
	for i, d := range deps {
		out[i] = TagDependency{Group: d.group, ID: d.id}
	}
	return out, nil
}

// dependencies returns the (group, GlobalID) of each entry of the tag's dependency table, in
// table order; an empty table gives nil.
func (ti tagInfo) dependencies() []dependency {
	if ti.deps == 0 {
		return nil
	}
	tab := ti.blockTab - ti.deps*depEntrySize
	out := make([]dependency, 0, ti.deps)
	for i := 0; i < ti.deps; i++ {
		e := tab + i*depEntrySize
		out = append(out, dependency{group: fourCC(uint32(u32(ti.tag, e))), id: uint32(u32(ti.tag, e+0x10))})
	}
	return out
}

// blockAbs returns the absolute offset and the size of data block idx. A block outside the header
// section is offset by the header size.
func (ti tagInfo) blockAbs(idx int) (int, int) {
	b := ti.blockTab + idx*blockEntrySize
	size := u32(ti.tag, b)
	abs := u64(ti.tag, b+8)
	if u16(ti.tag, b+6) != 0 {
		abs += ti.headerSize
	}
	return abs, size
}

// sectionResource: the section number (u16 at +6 of a block entry) of the resource data section.
// The sections are header, tag data and resource data; blockAbs only tells the first from the
// others.
const sectionResource = 2

// blockAbsSection is blockAbs for a block that may live in the resource data section, placed after
// the header and the tag data.
func (ti tagInfo) blockAbsSection(idx int) (int, int) {
	abs, size := ti.blockAbs(idx)
	if u16(ti.tag, ti.blockTab+idx*blockEntrySize+6) == sectionResource {
		abs += ti.dataSize
	}
	return abs, size
}

// blockBytes returns the bytes of data block idx, wherever its section is; nil when the block is
// out of range or out of the tag.
func (ti tagInfo) blockBytes(idx int) []byte {
	if idx < 0 || idx >= ti.dataBlocks {
		return nil
	}
	abs, size := ti.blockAbsSection(idx)
	if abs < 0 || size < 0 || abs+size > len(ti.tag) {
		return nil
	}
	return ti.tag[abs : abs+size]
}

// fieldRecords returns the records of the TagBlock field at offset field of block parent (a field
// of its first record, or of a later record when field is past the first) and the element count
// the field declares; nil and 0 when the field points to no block. The caller checks the records
// against its stride.
func (ti tagInfo) fieldRecords(parent, field int) ([]byte, int) {
	pb := ti.blockBytes(parent)
	if field < 0 || field+tagBlockCountOffset+4 > len(pb) {
		return nil, 0
	}
	target := ti.subBlockTarget(parent, field)
	if target < 0 {
		return nil, 0
	}
	return ti.blockBytes(target), u32(pb, field+tagBlockCountOffset)
}

// rootBlockIndex returns the block of the main struct (struct type 0).
func (ti tagInfo) rootBlockIndex() (int, error) {
	for i := 0; i < ti.structs; i++ {
		b := ti.structTab + i*structEntrySize
		if u16(ti.tag, b+0x10) == 0 {
			return i32(ti.tag, b+0x14), nil
		}
	}
	return 0, fmt.Errorf("root block not found")
}

// rootBlockRefs returns the distinct field offsets of the TagBlocks (struct type 1) owned by the
// root block, sorted by field offset, and the block each one points to.
func (ti tagInfo) rootBlockRefs() ([]int, []int, error) {
	tag := ti.tag
	rootBlock := -1
	for i := 0; i < ti.structs; i++ {
		b := ti.structTab + i*structEntrySize
		if u16(tag, b+0x10) == 0 {
			rootBlock = i32(tag, b+0x14)
			break
		}
	}
	if rootBlock < 0 {
		return nil, nil, fmt.Errorf("root block not found")
	}
	type ref struct{ off, target int }
	var refs []ref
	seen := map[int]bool{}
	for i := 0; i < ti.structs; i++ {
		b := ti.structTab + i*structEntrySize
		if u16(tag, b+0x10) != 1 || i32(tag, b+0x18) != rootBlock {
			continue
		}
		fo := u32(tag, b+0x1C)
		if fo < 0 || fo >= 0x10000 || seen[fo] {
			continue
		}
		seen[fo] = true
		refs = append(refs, ref{fo, i32(tag, b+0x14)})
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i].off < refs[j].off })
	offs := make([]int, len(refs))
	targets := make([]int, len(refs))
	for i, r := range refs {
		offs[i], targets[i] = r.off, r.target
	}
	return offs, targets, nil
}

// subBlockTarget resolves a nested TagBlock: the data block that the field at fieldOffset of a
// record of the parent block fieldBlock points to, or -1.
func (ti tagInfo) subBlockTarget(fieldBlock, fieldOffset int) int {
	for i := 0; i < ti.structs; i++ {
		b := ti.structTab + i*structEntrySize
		if u16(ti.tag, b+0x10) != 1 || i32(ti.tag, b+0x18) != fieldBlock {
			continue
		}
		if u32(ti.tag, b+0x1C) == fieldOffset {
			return i32(ti.tag, b+0x14)
		}
	}
	return -1
}

// bestTagInfo picks the header candidate whose struct table validates: the root block is found
// and every data block lies within the tag.
func bestTagInfo(tag []byte) (tagInfo, error) {
	last := fmt.Errorf("no header candidate")
	for _, ti := range tagCandidates(tag) {
		if _, err := ti.rootBlockIndex(); err != nil {
			last = err
			continue
		}
		ok := true
		for i := 0; i < ti.dataBlocks; i++ {
			abs, size := ti.blockAbs(i)
			if abs < 0 || size < 0 || abs+size > len(ti.tag) {
				ok = false
				break
			}
		}
		if !ok {
			last = fmt.Errorf("data block out of bounds")
			continue
		}
		return ti, nil
	}
	return tagInfo{}, last
}
