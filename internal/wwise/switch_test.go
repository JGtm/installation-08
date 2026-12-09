// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"reflect"
	"testing"
)

// switchBody is a v135 switch container's body: an empty NodeBaseParams, then group type, group,
// default value, continuous, the children list and one package per value.
func switchBody(group, def uint32, children []uint32, packages map[uint32]uint32, order []uint32) []byte {
	b := []byte{0, 0, 0}                  // override FX, FX count, override attachment
	b = le32(b, 0, 0)                     // OverrideBusId, DirectParentID
	b = append(b, 0, 0, 0, 0, 0)          // priority, props, ranged, positioning, aux
	b = le32(b, 0)                        // reflections aux bus
	b = append(b, 0, 0, 0, 0, 0, 0, 0, 0) // advanced settings, state props, state groups
	b = append(b, 0, 0, 1)                // RTPC count (u16), group type
	b = le32(b, group, def)               // group, default value
	b = append(b, 0)                      // continuous
	b = le32(b, uint32(len(children)))    // children
	b = le32(b, children...)              //
	b = le32(b, uint32(len(order)))       // packages
	for _, v := range order {
		b = le32(b, v, 1, packages[v])
	}
	return b
}

// TestAcousticSpaceSwitchKeepsItsBranchesByValue is the Bandit's first-person shot shape: a layer
// container (500) of a click pool (301) and a switch container (600) on acoustic_space_type with
// three values: interiornarrow (09c1d050) plays the short tail pool 302, interiorsmall (dcfff122)
// and the default exterioropen (d44dad57) the long one 303. The group still lists every tail;
// the switch says which values play which.
func TestAcousticSpaceSwitchKeepsItsBranchesByValue(t *testing.T) {
	if AcousticSpaceGroup != 0x87a3ead6 {
		t.Fatalf("acoustic_space_type hashes to %08x, want 87a3ead6", AcousticSpaceGroup)
	}
	play := le32([]byte{0x03, 0x04}, 500)
	pool := func(ids ...uint32) []byte {
		return append([]byte{0, 1, 2, 3}, le32(nil, append([]uint32{uint32(len(ids))}, ids...)...)...)
	}
	sw := switchBody(AcousticSpaceGroup, 0xd44dad57, []uint32{302, 303},
		map[uint32]uint32{0x09c1d050: 302, 0xdcfff122: 303, 0xd44dad57: 303}, []uint32{0xd44dad57, 0x09c1d050, 0xdcfff122})
	other := switchBody(ID("some_other_group"), 0xd44dad57, []uint32{302, 303},
		map[uint32]uint32{0x09c1d050: 302, 0xd44dad57: 303}, []uint32{0xd44dad57, 0x09c1d050})
	bk, err := ParseBank(buildBank(ID("sb_switch_test"), [][]byte{
		hircObject(HircSound, 401, soundBody(9001)),
		hircObject(HircSound, 402, soundBody(9002)),
		hircObject(HircSound, 403, soundBody(9003)),
		hircObject(HircSound, 404, soundBody(9004)),
		hircObject(HircRandomSeq, 301, pool(401)),
		hircObject(HircRandomSeq, 302, pool(402)),
		hircObject(HircRandomSeq, 303, pool(403, 404)),
		hircObject(HircSwitch, 600, sw),
		hircObject(HircSwitch, 601, other),
		hircObject(HircLayer, 500, pool(301, 600, 601)),
		hircObject(HircAction, 200, play),
		hircObject(HircEvent, 100, append([]byte{1}, le32(nil, 200)...)),
	}))
	if err != nil {
		t.Fatal(err)
	}
	groups, _, spaces := bk.EventLayersSpaced(100)
	want := [][]uint32{{9001}, {9002, 9003, 9004}, {9002, 9003, 9004}}
	if !reflect.DeepEqual(groups, want) {
		t.Fatalf("groups %v, want %v", groups, want)
	}
	if len(spaces) != 3 || spaces[0] != nil || spaces[2] != nil {
		t.Fatalf("spaces %+v: want only the acoustic_space_type switch (group 1) kept by value", spaces)
	}
	wantSpace := &SpaceSwitch{Default: 0xd44dad57, Branches: []SpaceBranch{
		{Values: []uint32{0x09c1d050}, Media: []uint32{9002}},
		{Values: []uint32{0xd44dad57, 0xdcfff122}, Media: []uint32{9003, 9004}},
	}}
	if !reflect.DeepEqual(spaces[1], wantSpace) {
		t.Errorf("space switch %+v, want %+v", spaces[1], wantSpace)
	}
	if got, _ := bk.EventLayersTimed(100); !reflect.DeepEqual(got, want) {
		t.Errorf("EventLayersTimed %v, want the same groups %v", got, want)
	}
}
