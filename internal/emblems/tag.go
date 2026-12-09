// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package emblems

// Ported from the Library: P:\software\infinite-library\tag.go (tagInfo, bestTagInfo and the
// block helpers) and objects.go (tagRef, fourCC). Only what the emblem readers use.
//
// A decompressed tag starts with a header that holds three tables: dependencies, data blocks and
// structs. The header does not say where it ends; the pair (headerSize, dataSize) that does is
// found by scanning a small window and keeping the positions whose sum is the tag's length.

import (
	"encoding/binary"
	"fmt"
	"math"
)

func u16(b []byte, o int) uint16 { return binary.LittleEndian.Uint16(b[o:]) }
func u32(b []byte, o int) int    { return int(binary.LittleEndian.Uint32(b[o:])) }
func i32(b []byte, o int) int    { return int(int32(binary.LittleEndian.Uint32(b[o:]))) }
func u64(b []byte, o int) int    { return int(binary.LittleEndian.Uint64(b[o:])) }
func f32(b []byte, o int) float32 {
	return math.Float32frombits(binary.LittleEndian.Uint32(b[o:]))
}

// tagInfo locates the tables of one candidate header.
type tagInfo struct {
	tag        []byte
	headerSize int
	dataSize   int
	deps       int
	dataBlocks int
	structs    int
	blockTab   int
	structTab  int
}

const (
	tagHeaderScanFrom   = 0x28
	tagHeaderScanTo     = 0x80
	depEntrySize        = 0x18
	blockEntrySize      = 0x10
	structEntrySize     = 0x20
	tagBlockCountOffset = 16
	sectionResource     = 2

	// A tag reference: GlobalID at +0x08, group fourCC at +0x14; 0xffffffff is no reference.
	tagRefOffID    = 0x08
	tagRefOffGroup = 0x14
	tagRefNone     = 0xffffffff
)

// tagCandidates lists the plausible positions of the (headerSize, dataSize) pair.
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
			ti := tagInfo{tag: tag, headerSize: hs, dataSize: ds,
				deps: u32(tag, H-0x20), dataBlocks: u32(tag, H-0x1C), structs: u32(tag, H-0x18)}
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

// blockAbs returns the absolute offset and the size of data block idx.
func (ti tagInfo) blockAbs(idx int) (int, int) {
	b := ti.blockTab + idx*blockEntrySize
	size := u32(ti.tag, b)
	abs := u64(ti.tag, b+8)
	if u16(ti.tag, b+6) != 0 {
		abs += ti.headerSize
	}
	return abs, size
}

// blockBytes returns the bytes of data block idx, wherever its section is; nil when out of range.
func (ti tagInfo) blockBytes(idx int) []byte {
	if idx < 0 || idx >= ti.dataBlocks {
		return nil
	}
	abs, size := ti.blockAbs(idx)
	if u16(ti.tag, ti.blockTab+idx*blockEntrySize+6) == sectionResource {
		abs += ti.dataSize
	}
	if abs < 0 || size < 0 || abs+size > len(ti.tag) {
		return nil
	}
	return ti.tag[abs : abs+size]
}

// fieldRecords returns the records of the TagBlock field at offset field of block parent and the
// element count the field declares; nil and 0 when the field points to no block.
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

// subBlockTarget resolves a nested TagBlock: the data block that the field at fieldOffset of a
// record of block fieldBlock points to, or -1.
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

// bestTagInfo picks the header candidate whose struct table validates.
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

// strideRecords returns the records of the TagBlock field at offset field of block parent and
// their count, checked against the stride; an absent block is no record.
func strideRecords(ti tagInfo, parent, field, stride int, what string) ([]byte, int, error) {
	recs, n := ti.fieldRecords(parent, field)
	if recs == nil || n == 0 {
		return nil, 0, nil
	}
	if n < 0 || len(recs) < n*stride {
		return nil, 0, fmt.Errorf("emblems: %s: %d bytes for %d records of %d", what, len(recs), n, stride)
	}
	return recs, n, nil
}

// tagRef reads the GlobalID and group of the tag reference at offset o of b; 0 and "" for none.
func tagRef(b []byte, o int) (uint32, string) {
	id := uint32(u32(b, o+tagRefOffID))
	if id == tagRefNone {
		return 0, ""
	}
	return id, fourCC(uint32(u32(b, o+tagRefOffGroup)))
}

// fourCC turns a group code read as a little-endian u32 into its four characters.
func fourCC(v uint32) string {
	b := []byte{byte(v >> 24), byte(v >> 16), byte(v >> 8), byte(v)}
	for _, c := range b {
		if c < 0x20 || c > 0x7e {
			return ""
		}
	}
	return string(b)
}

// guard turns a panic of a malformed tag (an index past its bytes) into an error.
func guard(what string, err *error) {
	if r := recover(); r != nil {
		*err = fmt.Errorf("emblems: malformed %s: %v", what, r)
	}
}
