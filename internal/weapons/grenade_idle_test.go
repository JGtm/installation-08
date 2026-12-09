// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"encoding/binary"
	"testing"
)

// ref writes a 16-byte tag reference (its GlobalID at +0, its group at +12, byte-reversed as the
// tags store it) at offset o of b.
func ref(b []byte, o int, group string, id uint32) {
	binary.LittleEndian.PutUint32(b[o:], id)
	for i := 0; i < 4; i++ {
		b[o+12+i] = group[3-i]
	}
}

func TestGrenadeEquipment(t *testing.T) {
	// Two grenade types as the gggl types block lays them out: eqip, then its proj 0x1c later.
	b := make([]byte, 0x200)
	ref(b, 0x40, "eqip", 0xbcabbe43)
	ref(b, 0x40+grenadeEquipmentBefore, "proj", 0x580b8831)
	ref(b, 0x110, "eqip", 0xcaaadcb0)
	ref(b, 0x110+grenadeEquipmentBefore, "proj", 0x6071a622)
	if got := grenadeEquipment(b, 0x6071a622); got != 0xcaaadcb0 {
		t.Errorf("plasma equipment %08x", got)
	}
	if got := grenadeEquipment(b, 0x580b8831); got != 0xbcabbe43 {
		t.Errorf("frag equipment %08x", got)
	}
	if got := grenadeEquipment(b, 0x12345678); got != 0 {
		t.Errorf("unknown projectile paired with %08x", got)
	}
	// A projectile reference with no equipment before it pairs with nothing.
	c := make([]byte, 0x80)
	ref(c, 0x40, "proj", 0x6071a622)
	if got := grenadeEquipment(c, 0x6071a622); got != 0 {
		t.Errorf("paired with %08x", got)
	}
}
