// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's vehicle_effects_test.go
// (infinite-library 85a64c2, 2026-11-22).
package library

import (
	"encoding/binary"
	"reflect"
	"testing"
)

// synthVehicleEffects: one attachment (an idle effect scaled by a function) and one sound
// attachment left out, and two functions (one with a mapping) -- the same shape
// synthWeaponEffects uses, but on a root larger than weap's, since a vehicle's own fields follow
// the shared obje base.
func synthVehicleEffects() []byte {
	root := make([]byte, weapOffAttachments+weapAttachmentSize+0x200) // vehicle-only tail
	att := make([]byte, 2*weapAttachmentSize)
	putTagRef(att, weapAttachOffType, 0x2b7a9c10, groupEffect)
	binary.LittleEndian.PutUint32(att[weapAttachOffMarker:], 0x19b2f001)
	binary.LittleEndian.PutUint32(att[weapAttachOffPrimary:], HashName("fx_engine"))
	putTagRef(att, weapAttachmentSize+weapAttachOffType, 0x11111111, groupSoundLoop)
	fns := make([]byte, 2*weapFunctionSize)
	binary.LittleEndian.PutUint32(fns[weapFnOffImport:], HashName("speed"))
	putF32(fns, weapFnOffDefault, 0)
	binary.LittleEndian.PutUint32(fns[weapFnOffExport:], HashName("fx_engine"))
	o := weapFunctionSize
	binary.LittleEndian.PutUint32(fns[o+weapFnOffFlags:], weapFnFlagInvert)
	binary.LittleEndian.PutUint32(fns[o+weapFnOffImport:], HashName("boost"))
	binary.LittleEndian.PutUint32(fns[o+weapFnOffExport:], HashName("fx_boost"))
	putBlockCount(root, weapOffAttachments, 2)
	putBlockCount(root, weapOffFunctions, 2)
	identity := fnBytes(FunctionIdentity, 0, 0, 0, 1, nil)
	mapped := fnBytes(FunctionConstant, 0, 0, 0.25, 0.75, nil)
	return synthTagRefs([][]byte{root, att, fns, identity, mapped},
		[]synthRef{{target: 3, owner: 2, field: weapFnOffMapping}, {target: 4, owner: 2, field: weapFunctionSize + weapFnOffMapping}},
		synthStruct{typ: 1, target: 1, parent: 0, field: weapOffAttachments},
		synthStruct{typ: 1, target: 2, parent: 0, field: weapOffFunctions})
}

func TestReadVehicleEffects(t *testing.T) {
	v, err := ReadVehicleEffects(1, synthVehicleEffects())
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Attachments) != 1 || !reflect.DeepEqual(v.Attachments[0], EffectAttachment{Effect: 0x2b7a9c10, Marker: 0x19b2f001, PrimaryScale: HashName("fx_engine")}) {
		t.Errorf("attachments %+v", v.Attachments)
	}
	if len(v.IdleAttachments()) != 1 {
		t.Errorf("idle %+v", v.IdleAttachments())
	}
	if len(v.Functions) != 2 {
		t.Fatalf("functions %+v", v.Functions)
	}
	f0, f1 := v.Functions[0], v.Functions[1]
	if f0.Import != HashName("speed") || f0.Export != HashName("fx_engine") || f0.Mapping != nil {
		t.Errorf("fx_engine %+v (an identity mapping reads as none)", f0)
	}
	if !f1.Invert || f1.Mapping == nil || f1.Mapping.Type != FunctionConstant || f1.Mapping.Min != 0.25 {
		t.Errorf("fx_boost %+v", f1)
	}
	short := synthTag([][]byte{make([]byte, 100)})
	if _, err := ReadVehicleEffects(2, short); err == nil {
		t.Error("a root too short to hold the obje base read")
	}
}
