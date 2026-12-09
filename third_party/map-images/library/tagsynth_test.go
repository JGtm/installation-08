// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's tagsynth_test.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import "encoding/binary"

// Synthetic tags for unit tests: a `ucsh` header with no dependency, the given data blocks (all
// in the tag data section, end to end) and struct entries. No byte of a game tag.

// synthStruct is one struct table entry: typ 0 names the root block (target), typ 1 a TagBlock
// field at offset field of block parent pointing to block target.
type synthStruct struct {
	typ, target, parent, field int
}

// synthRef is one data reference table entry: the data field at offset field of block owner holds
// the bytes of block target.
type synthRef struct {
	target, owner, field int
}

// synthTag builds a tag of the given data blocks; block 0 is the root.
func synthTag(blocks [][]byte, structs ...synthStruct) []byte {
	return synthTagRefs(blocks, nil, structs...)
}

// synthTagRefs is synthTag with a data reference table.
func synthTagRefs(blocks [][]byte, refs []synthRef, structs ...synthStruct) []byte {
	if len(structs) == 0 || structs[0].typ != 0 {
		structs = append([]synthStruct{{typ: 0, target: 0}}, structs...)
	}
	header := 0x50 + len(blocks)*blockEntrySize + len(structs)*structEntrySize + len(refs)*dataRefStride
	var data []byte
	tag := make([]byte, header)
	copy(tag, stringTableMagic)
	le := binary.LittleEndian
	le.PutUint32(tag[4:], 27)
	le.PutUint32(tag[0x1c:], uint32(len(blocks)))
	le.PutUint32(tag[0x20:], uint32(len(structs)))
	for i, b := range blocks {
		e := 0x50 + i*blockEntrySize
		le.PutUint32(tag[e:], uint32(len(b)))
		le.PutUint16(tag[e+6:], 1)
		le.PutUint64(tag[e+8:], uint64(len(data)))
		data = append(data, b...)
	}
	if len(data) == 0 {
		data = []byte{0}
	}
	st := 0x50 + len(blocks)*blockEntrySize
	for i, s := range structs {
		e := st + i*structEntrySize
		le.PutUint16(tag[e+0x10:], uint16(s.typ))
		le.PutUint32(tag[e+0x14:], uint32(int32(s.target)))
		le.PutUint32(tag[e+0x18:], uint32(int32(s.parent)))
		le.PutUint32(tag[e+0x1c:], uint32(s.field))
	}
	le.PutUint32(tag[stringTableOffHeader-headerOffRefCount:], uint32(len(refs)))
	rt := st + len(structs)*structEntrySize
	for i, r := range refs {
		e := rt + i*dataRefStride
		le.PutUint32(tag[e+dataRefOffTarget:], uint32(int32(r.target)))
		le.PutUint32(tag[e+dataRefOffOwner:], uint32(int32(r.owner)))
		le.PutUint32(tag[e+dataRefOffField:], uint32(r.field))
	}
	le.PutUint32(tag[stringTableOffHeader:], uint32(header))
	le.PutUint32(tag[stringTableOffHeader+4:], uint32(len(data)))
	return append(tag, data...)
}

// putTagRef writes a tag reference to id of group (four characters) at offset o of b.
func putTagRef(b []byte, o int, id uint32, group string) {
	binary.LittleEndian.PutUint32(b[o+tagRefOffID:], id)
	g := []byte(group)
	binary.LittleEndian.PutUint32(b[o+tagRefOffGroup:], uint32(g[0])<<24|uint32(g[1])<<16|uint32(g[2])<<8|uint32(g[3]))
}

// putBlockCount writes the element count of the TagBlock field at offset field of b.
func putBlockCount(b []byte, field, n int) {
	binary.LittleEndian.PutUint32(b[field+tagBlockCountOffset:], uint32(n))
}

// synthLanguage builds one language tag of a string table: texts by key.
func synthLanguage(texts map[uint32]string, order []uint32) []byte {
	var keys, text []byte
	for _, k := range order {
		keys = binary.LittleEndian.AppendUint32(keys, k)
		keys = binary.LittleEndian.AppendUint32(keys, uint32(len(text)))
		text = append(append(text, texts[k]...), 0)
	}
	return synthTag([][]byte{make([]byte, 0x20), keys, text})
}
