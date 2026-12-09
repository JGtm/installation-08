// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package footstepsounds

import (
	"reflect"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

// TestSpaceLayerMapsBranchesToTakes: an acoustic space switch's branch media become take indexes,
// a media that was not extracted is dropped, and a branch left with no take is dropped too.
func TestSpaceLayerMapsBranchesToTakes(t *testing.T) {
	sw := &wwise.SpaceSwitch{Default: 0xd44dad57, Branches: []wwise.SpaceBranch{
		{Values: []uint32{0x09c1d050}, Media: []uint32{11, 12}},
		{Values: []uint32{0xd44dad57, 0x1542dac0}, Media: []uint32{13, 99}},
		{Values: []uint32{0x41340480}, Media: []uint32{98}},
	}}
	got := spaceLayer(sw, map[uint32]int{11: 2, 12: 3, 13: 4})
	want := &SpaceLayer{Default: "d44dad57", Branches: []SpaceBranch{
		{Values: []string{"09c1d050"}, Takes: []int{2, 3}},
		{Values: []string{"d44dad57", "1542dac0"}, Takes: []int{4}},
	}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("space layer %+v, want %+v", got, want)
	}
	if spaceLayer(nil, nil) != nil {
		t.Error("no switch must give no space layer")
	}
}
