// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's vehicle_damage_test.go
// (infinite-library 1bf021a, 2026-11-22).
package library

import (
	"encoding/binary"
	"testing"
)

// synthDamageVehi builds a `vehi` whose root names one effect at +0xd68 and whose damage block
// (root field +0xab8) holds three 632-byte sections: "warthog_d" with a tracker, "warthog_b_d"
// with an empty tracker block, and a nameless section with no tracker block at all.
func synthDamageVehi() []byte {
	root := make([]byte, vehiOffExplosion+tagRefSize)
	putTagRef(root, vehiOffExplosion, 0x00003001, "effe")
	putBlockCount(root, vehiOffDamage, 3)
	dmg := make([]byte, 3*dmgRecordSize)
	rec0 := dmg[0:dmgRecordSize]
	binary.LittleEndian.PutUint32(rec0[dmgOffNameID:], HashName("warthog_d"))
	copy(rec0[dmgOffName:], "warthog_d")
	rec1 := dmg[dmgRecordSize : 2*dmgRecordSize]
	binary.LittleEndian.PutUint32(rec1[dmgOffNameID:], HashName("warthog_b_d"))
	copy(rec1[dmgOffName:], "warthog_b_d")
	track0 := make([]byte, tagRefSize)
	putTagRef(track0, 0, 0x00007777, "trak")
	track1 := make([]byte, tagRefSize) // an empty tracker block: the section carries none
	return synthTag([][]byte{root, dmg, track0, track1},
		synthStruct{typ: 1, target: 1, parent: 0, field: vehiOffDamage},
		synthStruct{typ: 1, target: 2, parent: 1, field: dmgOffTracker},
		synthStruct{typ: 1, target: 3, parent: 1, field: dmgOffTracker + dmgRecordSize})
}

// TestReadVehicleDamage: the three sections decode name and tracker field by field; the effect
// at +0xd68 is read; the empty and missing tracker blocks both give 0.
func TestReadVehicleDamage(t *testing.T) {
	vd, err := readVehicleDamage(synthDamageVehi())
	if err != nil {
		t.Fatal(err)
	}
	if vd.Destruction != 0x00003001 {
		t.Errorf("destruction %08x, want 00003001", vd.Destruction)
	}
	if len(vd.Sections) != 3 {
		t.Fatalf("sections %+v, want 3", vd.Sections)
	}
	s0, s1, s2 := vd.Sections[0], vd.Sections[1], vd.Sections[2]
	if s0.Name != HashName("warthog_d") || s0.NameText != "warthog_d" || s0.Tracker != 0x00007777 {
		t.Errorf("section 0: %+v", s0)
	}
	if s1.Name != HashName("warthog_b_d") || s1.NameText != "warthog_b_d" || s1.Tracker != 0 {
		t.Errorf("section 1 (empty tracker block): %+v", s1)
	}
	if s2.Name != 0 || s2.NameText != "" || s2.Tracker != 0 {
		t.Errorf("section 2 (no tracker block): %+v", s2)
	}
}

// TestReadVehicleDamageRefusesAPartialBlock: a damage block that is not a whole number of
// 632-byte records is an error, never a guess.
func TestReadVehicleDamageRefusesAPartialBlock(t *testing.T) {
	v := synthDamageVehi()
	ti, err := bestTagInfo(v)
	if err != nil {
		t.Fatal(err)
	}
	blk, err := ti.rootBlockIndex()
	if err != nil {
		t.Fatal(err)
	}
	putBlockCount(ti.blockBytes(blk), vehiOffDamage, 5) // 3 records' worth of bytes, declared 5
	if _, err := readVehicleDamage(v); err == nil {
		t.Fatal("5 damage sections declared on 3 records' worth of bytes read without complaint")
	}
}
