// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package eventsounds

import (
	"encoding/binary"
	"testing"
)

// buildSwitchBody writes a minimal, all-zero-flags NodeBaseParams (every gate byte 0, so every
// optional section is empty) followed by a switch container's own fields: GroupType, Group,
// Default, Continuous, an empty children list, then the packages (value, node ids).
func buildSwitchBody(t *testing.T, group, def uint32, packages [][2]uint32) []byte {
	t.Helper()
	var b []byte
	u8 := func(v byte) { b = append(b, v) }
	u16 := func(v uint16) { b = binary.LittleEndian.AppendUint16(b, v) }
	u32 := func(v uint32) { b = binary.LittleEndian.AppendUint32(b, v) }

	// NodeBaseParams, all-zero-flags path.
	u8(0)                             // override parent FX
	u8(0)                             // effects count
	u8(0)                             // override attachment params
	u32(0)                            // OverrideBusId
	u32(0)                            // DirectParentID
	u8(0)                             // priority bits
	u8(0)                             // prop count
	u8(0)                             // ranged prop count
	u8(0)                             // positioning bits (bit0 clear -> nothing further read)
	u8(0)                             // aux flags (bit3 clear -> no 16-byte block)
	u32(0)                            // reflections aux bus
	b = append(b, make([]byte, 6)...) // advanced settings
	u8(0)                             // state-props varint count (single-byte 0)
	u8(0)                             // state-groups varint count (single-byte 0)
	u16(0)                            // RTPC count

	// Switch container's own fields.
	u8(0) // GroupType
	u32(group)
	u32(def)
	u8(0)  // Continuous
	u32(0) // children count (empty)
	u32(uint32(len(packages)))
	for _, p := range packages {
		u32(p[0]) // value
		u32(1)    // one node
		u32(p[1]) // node id
	}
	return b
}

func TestReadSwitchContainer(t *testing.T) {
	body := buildSwitchBody(t, 0x87a3ead6, 0x41340480, [][2]uint32{
		{0x41340480, 0x23175e98},
		{0x99999999, 0x277369d0},
	})
	sw, err := readSwitchContainer(body)
	if err != nil {
		t.Fatalf("readSwitchContainer: %v", err)
	}
	if sw.Group != 0x87a3ead6 {
		t.Errorf("Group = %08x, want 87a3ead6", sw.Group)
	}
	if sw.Default != 0x41340480 {
		t.Errorf("Default = %08x, want 41340480", sw.Default)
	}
	if len(sw.Packages) != 2 {
		t.Fatalf("Packages = %d, want 2", len(sw.Packages))
	}
	nodes := sw.defaultNodes()
	if len(nodes) != 1 || nodes[0] != 0x23175e98 {
		t.Errorf("defaultNodes() = %v, want [23175e98]", nodes)
	}
}

func TestReadSwitchContainerDefaultNotInPackages(t *testing.T) {
	body := buildSwitchBody(t, 0x1, 0xdeadbeef, [][2]uint32{{0x2, 0x3}})
	sw, err := readSwitchContainer(body)
	if err != nil {
		t.Fatalf("readSwitchContainer: %v", err)
	}
	if nodes := sw.defaultNodes(); nodes != nil {
		t.Errorf("defaultNodes() = %v, want nil (no package matches the default)", nodes)
	}
}
