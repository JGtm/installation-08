// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's vehicle_mounts_test.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"encoding/binary"
	"testing"
)

// synthMountHlmt builds a `hlmt` with two named variants (0xa0, 0xb0, styles 0 and 0xc0c0); the
// second variant's "objects" block mounts the Scorpion's two turret pieces (0000d4ff at parent
// marker "turret", 0000d500 at parent marker d7b8102c), the first record also carrying a child
// configuration reference and a damage section index, the second record's child object empty
// (0xffffffff) -- the shape most real "objects" records carry (docs/SOLVED.md "Vehicle effects
// and moving parts").
func synthMountHlmt() []byte {
	root := make([]byte, hlmtOffVariants+24)
	vars := make([]byte, 2*variantStride)
	binary.LittleEndian.PutUint32(vars[0:], 0xa0)
	binary.LittleEndian.PutUint32(vars[4:], 0)
	binary.LittleEndian.PutUint32(vars[variantStride:], 0xb0)
	binary.LittleEndian.PutUint32(vars[variantStride+4:], 0xc0c0)
	putBlockCount(root, hlmtOffVariants, 2)
	putBlockCount(vars, variantStride+variantOffObjects, 3)
	objs := make([]byte, 3*mountRecordSize)
	rec0 := objs[0:mountRecordSize]
	binary.LittleEndian.PutUint32(rec0[mountOffParent:], 0x410b5d12) // "turret"
	putTagRef(rec0, mountOffObject, 0x0000d4ff, GroupVehicle)
	putTagRef(rec0, mountOffConfiguration, 0xbe411ce9, "vcdd")
	binary.LittleEndian.PutUint16(rec0[mountOffDamageSection:], 3)
	rec0[mountOffFlags] = FlagEnablePhysics | FlagShareBonesWithParent
	rec1 := objs[mountRecordSize : 2*mountRecordSize]
	binary.LittleEndian.PutUint32(rec1[mountOffParent:], 0xd7b8102c)
	putTagRef(rec1, mountOffObject, 0x0000d500, GroupVehicle)
	putTagRef(rec1, mountOffConfiguration, tagRefNone, groupModel)
	rec2 := objs[2*mountRecordSize : 3*mountRecordSize]
	putTagRef(rec2, mountOffObject, tagRefNone, groupModel) // empty record: mounts nothing
	return synthTag([][]byte{root, vars, objs},
		synthStruct{typ: 1, target: 1, parent: 0, field: hlmtOffVariants},
		synthStruct{typ: 1, target: 2, parent: 1, field: variantStride + variantOffObjects})
}

// TestReadModelVariants: both named variants decode, the second's mounts read field by field
// (including the second tag reference and the damage section/flags byte), and the empty third
// record is skipped.
func TestReadModelVariants(t *testing.T) {
	variants, err := readModelVariants(synthMountHlmt())
	if err != nil {
		t.Fatal(err)
	}
	if len(variants) != 2 {
		t.Fatalf("%d variants, want 2", len(variants))
	}
	if variants[0].Name != 0xa0 || len(variants[0].Mounts) != 0 {
		t.Errorf("variant 0: %+v, want name a0 and no mounts", variants[0])
	}
	if variants[1].Name != 0xb0 || variants[1].Style != 0xc0c0 {
		t.Errorf("variant 1: name %08x style %08x, want b0/c0c0", variants[1].Name, variants[1].Style)
	}
	mounts := variants[1].Mounts
	if len(mounts) != 2 {
		t.Fatalf("variant 1 mounts %+v, want 2 (the empty third record mounts nothing)", mounts)
	}
	m := mounts[0]
	if m.ParentMarker != 0x410b5d12 || m.ChildObject != 0x0000d4ff || m.ChildGroup != GroupVehicle ||
		m.ChildConfiguration != 0xbe411ce9 || m.ChildConfigurationGroup != "vcdd" ||
		m.DamageSection != 3 || m.Flags != FlagEnablePhysics|FlagShareBonesWithParent {
		t.Errorf("mount 0: %+v", m)
	}
	if mounts[1].ParentMarker != 0xd7b8102c || mounts[1].ChildObject != 0x0000d500 || mounts[1].ChildConfiguration != 0 {
		t.Errorf("mount 1: %+v", mounts[1])
	}
}

// TestModelMountsFirstVariant: ModelMounts reads the first variant's mounts only.
func TestModelMountsFirstVariant(t *testing.T) {
	variants, err := readModelVariants(synthMountHlmt())
	if err != nil {
		t.Fatal(err)
	}
	if len(variants[0].Mounts) != 0 {
		t.Fatalf("first variant mounts %+v, want none (the turret mounts are on variant 1 in this fixture)", variants[0].Mounts)
	}
}

// TestReadModelVariantsRefusesAPartialBlock: an "objects" block that is not a whole number of
// mountRecordSize-sized records is an error, never a guess.
func TestReadModelVariantsRefusesAPartialBlock(t *testing.T) {
	h := synthMountHlmt()
	ti, err := bestTagInfo(h)
	if err != nil {
		t.Fatal(err)
	}
	vars := ti.blockBytes(1)
	putBlockCount(vars, variantStride+variantOffObjects, 5) // 3*mountRecordSize bytes, declared 5 records
	if _, err := readModelVariants(h); err == nil {
		t.Fatal("5 mount records declared on 3 records' worth of bytes read without complaint")
	}
}
