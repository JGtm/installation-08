// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, tests TagDependencies on a synthetic tag.
package library

import (
	"encoding/binary"
	"testing"
)

// synthTagWithDeps is synthTagRefs with a dependency table prepended before the block table.
func synthTagWithDeps(deps []TagDependency, blocks [][]byte, refs []synthRef, structs ...synthStruct) []byte {
	if len(structs) == 0 || structs[0].typ != 0 {
		structs = append([]synthStruct{{typ: 0, target: 0}}, structs...)
	}
	depTab := 0x50
	blockTab := depTab + len(deps)*depEntrySize
	header := blockTab + len(blocks)*blockEntrySize + len(structs)*structEntrySize + len(refs)*dataRefStride
	var data []byte
	tag := make([]byte, header)
	copy(tag, stringTableMagic)
	le := binary.LittleEndian
	le.PutUint32(tag[4:], 27)
	le.PutUint32(tag[0x18:], uint32(len(deps)))
	le.PutUint32(tag[0x1c:], uint32(len(blocks)))
	le.PutUint32(tag[0x20:], uint32(len(structs)))
	for i, d := range deps {
		e := depTab + i*depEntrySize
		g := []byte(d.Group)
		le.PutUint32(tag[e:], uint32(g[0])<<24|uint32(g[1])<<16|uint32(g[2])<<8|uint32(g[3]))
		le.PutUint32(tag[e+0x10:], d.ID)
	}
	for i, b := range blocks {
		e := blockTab + i*blockEntrySize
		le.PutUint32(tag[e:], uint32(len(b)))
		le.PutUint16(tag[e+6:], 1)
		le.PutUint64(tag[e+8:], uint64(len(data)))
		data = append(data, b...)
	}
	if len(data) == 0 {
		data = []byte{0}
	}
	st := blockTab + len(blocks)*blockEntrySize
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

func TestTagDependencies(t *testing.T) {
	want := []TagDependency{{Group: "effe", ID: 0x0e2ec46b}, {Group: "bloc", ID: 0xd2939254}, {Group: "gldf", ID: 0x11223344}}
	tag := synthTagWithDeps(want, [][]byte{make([]byte, 0x40)}, nil)
	got, err := TagDependencies(tag)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(want) {
		t.Fatalf("deps %+v", got)
	}
	for i, d := range want {
		if got[i] != d {
			t.Errorf("dep %d: %+v, want %+v", i, got[i], d)
		}
	}
	// A tag with no dependency table reads as nil.
	none, err := TagDependencies(synthTag([][]byte{make([]byte, 0x40)}))
	if err != nil {
		t.Fatal(err)
	}
	if none != nil {
		t.Errorf("empty table %+v, want nil", none)
	}
}
