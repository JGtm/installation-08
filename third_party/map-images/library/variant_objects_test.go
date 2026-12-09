// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's variant_objects_test.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"encoding/binary"
	"testing"
)

// LOCAL-CHANGE (onyx): TestEmptySectionsIsErrNoSections and TestAttachmentPose are not ported (the
// render model decode and attachment placement are not).

// synthVariantHlmt builds a `hlmt` with two variants named 0xa and 0xb; variant 0xb attaches two
// objects: `bloc` 0x1111 at marker 0x51 and `scen` 0x2222 at marker 0x52 (child variant 0x99).
func synthVariantHlmt() []byte {
	root := make([]byte, hlmtOffVariants+24)
	vars := make([]byte, 2*variantStride)
	binary.LittleEndian.PutUint32(vars[0:], 0xa)
	binary.LittleEndian.PutUint32(vars[variantStride:], 0xb)
	putBlockCount(root, hlmtOffVariants, 2)
	putBlockCount(vars, variantStride+variantOffObjects, 2)
	objs := make([]byte, 2*variantObjectStride)
	binary.LittleEndian.PutUint32(objs[variantObjectOffParent:], 0x51)
	putTagRef(objs, variantObjectOffObject, 0x1111, "bloc")
	r := objs[variantObjectStride:]
	binary.LittleEndian.PutUint32(r[variantObjectOffParent:], 0x52)
	binary.LittleEndian.PutUint32(r[variantObjectOffVariant:], 0x99)
	putTagRef(r, variantObjectOffObject, 0x2222, "scen")
	return synthTag([][]byte{root, vars, objs},
		synthStruct{typ: 1, target: 1, parent: 0, field: hlmtOffVariants},
		synthStruct{typ: 1, target: 2, parent: 1, field: variantStride + variantOffObjects})
}

// TestReadVariantObjects: the named variant's objects, decoded field by field; name 0 and an
// unknown name read the first variant, which attaches nothing.
func TestReadVariantObjects(t *testing.T) {
	h := synthVariantHlmt()
	got, err := readVariantObjects(h, 0xb)
	if err != nil {
		t.Fatal(err)
	}
	want := []VariantObject{
		{ParentMarker: 0x51, Object: 0x1111, Group: "bloc"},
		{ParentMarker: 0x52, ChildVariant: 0x99, Object: 0x2222, Group: "scen"},
	}
	if len(got) != len(want) {
		t.Fatalf("variant 0xb: %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("object %d: %+v, want %+v", i, got[i], want[i])
		}
	}
	for _, name := range []uint32{0, 0xa, 0xc} {
		if got, err := readVariantObjects(h, name); err != nil || got != nil {
			t.Errorf("variant %#x: %+v, %v; want the first variant, without objects", name, got, err)
		}
	}
}

// TestReadVariantObjectsRefusesAPartialBlock: an objects block that is not count x 72 bytes is an
// error, never a guess.
func TestReadVariantObjectsRefusesAPartialBlock(t *testing.T) {
	h := synthVariantHlmt()
	ti, err := bestTagInfo(h)
	if err != nil {
		t.Fatal(err)
	}
	vars := ti.blockBytes(1)
	putBlockCount(vars, variantStride+variantOffObjects, 3)
	if _, err := readVariantObjects(h, 0xb); err == nil {
		t.Fatal("3 objects declared on 144 bytes read")
	}
}
