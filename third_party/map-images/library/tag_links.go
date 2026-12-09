// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's tag_links.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// Navigation of the struct table of an animation graph (`jmad`), where everything goes through
// links between data blocks.
//
// Three kinds of links carry the structure of the graph (measured on the `jmad` tags 6514a7e3
// and 000033ce):
//
//	struct of type 1 (TagBlock)  : the owner block holds at `field` a TagBlock whose content is
//	                               the block `target`
//	struct of type 3 (resource)  : a tag resource "exploded" into the tag: its root record is the
//	                               block `target`
//	data reference (0x14 bytes)  : { +8 target block, +0xC owner block, +0x10 field }; the
//	                               field (24 bytes) of the owner designates the bytes of the target
//
// The data reference table follows the struct table; its count sits at -0x14 from the
// (headerSize, dataSize) pair of the header, like the dependency, block and struct counts.

import "fmt"

// Struct-table links.
const (
	linkTypeTagBlock = 1
	linkTypeResource = 3

	dataRefStride         = 0x14
	dataRefOffTarget      = 0x08
	dataRefOffOwner       = 0x0C
	dataRefOffField       = 0x10
	headerOffRefCount     = 0x14 // backwards from the (headerSize, dataSize) pair
	headerOffBlocksFromHS = 0x18 // the block table follows the pair and the dependencies
)

// tagLink: a link of the struct table or of the data reference table.
type tagLink struct {
	field, target int
}

// tagNavigator: the links of a tag, grouped by owner block and by kind.
type tagNavigator struct {
	ti        tagInfo
	blocks    map[int][]tagLink // TagBlock (type 1)
	resources map[int][]tagLink // exploded resources (type 3)
	data      map[int][]tagLink // data references
}

// newTagNavigator reads the struct table and the data reference table in one pass.
func newTagNavigator(tag []byte) (*tagNavigator, error) {
	ti, err := bestTagInfo(tag)
	if err != nil {
		return nil, err
	}
	n := &tagNavigator{ti: ti, blocks: map[int][]tagLink{}, resources: map[int][]tagLink{}, data: map[int][]tagLink{}}
	for i := 0; i < ti.structs; i++ {
		b := ti.structTab + i*structEntrySize
		l := tagLink{field: u32(tag, b+0x1C), target: i32(tag, b+0x14)}
		owner := i32(tag, b+0x18)
		switch u16(tag, b+0x10) {
		case linkTypeTagBlock:
			n.blocks[owner] = append(n.blocks[owner], l)
		case linkTypeResource:
			n.resources[owner] = append(n.resources[owner], l)
		}
	}
	h := ti.blockTab - headerOffBlocksFromHS - ti.deps*depEntrySize
	if h < headerOffRefCount {
		return nil, fmt.Errorf("tag header: block table at %#x, before the size pair", ti.blockTab)
	}
	refs := u32(tag, h-headerOffRefCount)
	start := ti.structTab + ti.structs*structEntrySize
	if refs < 0 || start+refs*dataRefStride > ti.headerSize {
		return nil, fmt.Errorf("data reference table (%d) outside the header", refs)
	}
	for i := 0; i < refs; i++ {
		r := start + i*dataRefStride
		owner := i32(tag, r+dataRefOffOwner)
		n.data[owner] = append(n.data[owner], tagLink{field: u32(tag, r+dataRefOffField), target: i32(tag, r+dataRefOffTarget)})
	}
	return n, nil
}

// root returns the block of the tag's root record.
func (n *tagNavigator) root() (int, error) { return n.ti.rootBlockIndex() }

// bytes returns the content of a data block, or nil when out of bounds.
func (n *tagNavigator) bytes(block int) []byte {
	if block < 0 || block >= n.ti.dataBlocks {
		return nil
	}
	abs, size := n.ti.blockAbsSection(block)
	if abs < 0 || size < 0 || abs+size > len(n.ti.tag) {
		return nil
	}
	return n.ti.tag[abs : abs+size]
}

// tagBlock returns the block of the TagBlock that `owner` holds at `field`, -1 when it is empty.
func (n *tagNavigator) tagBlock(owner, field int) int {
	for _, l := range n.blocks[owner] {
		if l.field == field {
			return l.target
		}
	}
	return -1
}

// count returns the element count of the TagBlock that `owner` holds at `field` (u32 at +16 of
// the field).
func (n *tagNavigator) count(owner, field int) int {
	b := n.bytes(owner)
	if field < 0 || field+tagBlockCountOffset+4 > len(b) {
		return 0
	}
	return u32(b, field+tagBlockCountOffset)
}

// records returns the block of the TagBlock (`owner`, `field`), its count and its stride; a block
// size that is not count times the expected stride is an error (the stride would be wrong).
func (n *tagNavigator) records(owner, field, expectedStride int) ([]byte, int, error) {
	block := n.tagBlock(owner, field)
	nb := n.count(owner, field)
	if block < 0 || nb == 0 {
		return nil, 0, nil
	}
	b := n.bytes(block)
	if len(b) != nb*expectedStride {
		return nil, 0, fmt.Errorf("block of field %#x: %d bytes for %d records of %d", field, len(b), nb, expectedStride)
	}
	return b, nb, nil
}
