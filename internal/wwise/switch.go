// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"fmt"
	"sort"
)

// switch.go reads a switch container's own selection fields (group, default value, and the
// value-to-node packages) from its raw HIRC body: NodeBaseParams, then AkSwitchCntr. The layout is
// the infinite-library's mapextractor/internal/himap/wwise_hirc.go readNodeBase/readSwitch, the
// same port internal/eventsounds/switch.go made for the grenade and Dynamo detonations.
//
// THE RULE (2026-12-07): a switch container on the group acoustic_space_type (AcousticSpaceGroup)
// is kept as value-keyed branches (SpaceSwitch, EventLayersSpaced): each branch's media with the
// switch values that select it, and the container's default value. The game sets the value from
// the level's acoustic zone the sound plays in (the zone's `snde`, decoded by the Library,
// 2026-12-07), so the viewer picks the branch per zone. Merged into one pool of alternative takes,
// the Bandit's first-person shot (snd! 781c84c6, switch 19cf2457) drew a random space per shot,
// one in five with a 5 s tail (Jordan, test.45: "too much reverb ... almost sounding like the
// S7"). Every other switch group keeps the old merged walk: nothing here evaluates it.

// switchCursor reads sequential fields from a HIRC object body, erroring past the end.
type switchCursor struct {
	b   []byte
	p   int
	err error
}

func (c *switchCursor) take(n int) []byte {
	if c.err != nil {
		return nil
	}
	if n < 0 || c.p+n > len(c.b) {
		c.err = fmt.Errorf("field of %d bytes at +%#x past the end (%d bytes)", n, c.p, len(c.b))
		return nil
	}
	s := c.b[c.p : c.p+n]
	c.p += n
	return s
}

func (c *switchCursor) u8() uint8 {
	if s := c.take(1); s != nil {
		return s[0]
	}
	return 0
}

func (c *switchCursor) u16() uint16 {
	if s := c.take(2); s != nil {
		return binary.LittleEndian.Uint16(s)
	}
	return 0
}

func (c *switchCursor) u32() uint32 {
	if s := c.take(4); s != nil {
		return binary.LittleEndian.Uint32(s)
	}
	return 0
}

func (c *switchCursor) skip(n int) { c.take(n) }

// count reads a u32 count of items of at least min bytes each, refusing one the body cannot hold.
func (c *switchCursor) count(min int) int {
	n := int(c.u32())
	if c.err == nil && min > 0 && n*min > len(c.b)-c.p {
		c.err = fmt.Errorf("count %d at +%#x does not fit %d bytes", n, c.p-4, len(c.b)-c.p)
		return 0
	}
	return n
}

// varint reads a Wwise 7-bit-per-byte variable length integer.
func (c *switchCursor) varint() int {
	if c.err != nil {
		return 0
	}
	v := 0
	for i := 0; i < 4 && c.p+i < len(c.b); i++ {
		v = v<<7 | int(c.b[c.p+i]&0x7f)
		if c.b[c.p+i]&0x80 == 0 {
			c.p += i + 1
			return v
		}
	}
	c.err = fmt.Errorf("variable-length integer at +%#x does not read", c.p)
	return 0
}

// skipNodeBase skips NodeBaseParams in full, leaving the cursor on a switch container's own fields.
func (c *switchCursor) skipNodeBase() {
	c.u8() // override parent FX
	if n := int(c.u8()); n > 0 {
		c.skip(1 + 7*n)
	}
	c.u8()           // override attachment params
	c.skip(8)        // OverrideBusId, DirectParentID
	c.u8()           // priority bits
	n := int(c.u8()) // property bundle: n ids, then n u32 values
	c.skip(n)
	c.skip(n * 4)
	n = int(c.u8()) // ranged modifiers: n ids, then n (min, max) u32 pairs
	c.skip(n)
	c.skip(n * 8)
	c.skipPositioning()
	if aux := c.u8(); aux&(1<<3) != 0 {
		c.skip(16)
	}
	c.u32()                // reflections aux bus
	c.skip(6)              // advanced settings
	for range c.varint() { // state props
		c.varint()
		c.skip(2)
	}
	for i, n := 0, c.varint(); i < n && c.err == nil; i++ { // state groups
		c.u32()
		c.u8()
		c.skip(8 * c.varint())
	}
	for i, n := 0, int(c.u16()); i < n && c.err == nil; i++ { // RTPCs
		c.skip(4)
		c.skip(2)
		c.varint()
		c.skip(5)
		c.skip(12 * int(c.u16()))
	}
}

// skipPositioning skips the positioning params (version > 129 branch).
func (c *switchCursor) skipPositioning() {
	bits := c.u8()
	if bits&1 == 0 || bits&2 == 0 {
		return
	}
	c.u8() // 3D bits
	if (bits>>5)&3 == 0 {
		return
	}
	c.skip(5)
	c.skip(16 * c.count(16))
	m := c.count(8)
	c.skip(8 * m)
	c.skip(12 * m)
}

// Switch is a switch container's selection: its group, its default value, and the nodes each
// value's package plays.
type Switch struct {
	Group    uint32
	Default  uint32
	Packages map[uint32][]uint32
}

// ParseSwitch reads a HircSwitch object's body into its selection fields.
func ParseSwitch(body []byte) (Switch, error) {
	c := &switchCursor{b: body}
	c.skipNodeBase()
	c.u8() // group type (switch or state)
	s := Switch{Group: c.u32(), Default: c.u32(), Packages: map[uint32][]uint32{}}
	c.u8() // continuous
	c.skip(4 * c.count(4))
	for i, n := 0, c.count(8); i < n && c.err == nil; i++ {
		v := c.u32()
		k := c.count(4)
		for j := 0; j < k && c.err == nil; j++ {
			s.Packages[v] = append(s.Packages[v], c.u32())
		}
	}
	if c.err != nil {
		return Switch{}, c.err
	}
	return s, nil
}

// AcousticSpaceGroup is the switch group acoustic_space_type (87a3ead6), which the game sets from
// the acoustic zone a sound plays in. Its nine values (Library, 2026-12-07): 09c1d050
// interiornarrow, dcfff122 interiorsmall, 4a695f35 interiormed, 43c34786 interiorlarge, 1542dac0
// exteriorsmall, 89c28a2f exteriormed, 75c5a7a8 exteriorlarge, d44dad57 exterioropen, and 41340480
// (unnamed; INFERRED "exterior reflective").
var AcousticSpaceGroup = ID("acoustic_space_type")

// SpaceBranch is one branch of an acoustic_space_type switch: the switch values that select it
// and the media it plays (one of them per play, as a random container).
type SpaceBranch struct {
	Values []uint32
	Media  []uint32
}

// SpaceSwitch is an acoustic_space_type switch container as value-keyed branches. Default is the
// value Wwise plays when nothing sets the switch.
type SpaceSwitch struct {
	Default  uint32
	Branches []SpaceBranch
}

// spaceSwitch reads o as an acoustic_space_type switch container: false for any other object or
// group, or a body that does not read. Values that play the same node list share one branch;
// values are visited in ascending order, so the branch order is fixed.
func (bk *Bank) spaceSwitch(o HircObject) (*SpaceSwitch, bool) {
	if o.Type != HircSwitch {
		return nil, false
	}
	s, err := ParseSwitch(o.Body)
	if err != nil || s.Group != AcousticSpaceGroup {
		return nil, false
	}
	values := make([]uint32, 0, len(s.Packages))
	for v := range s.Packages {
		values = append(values, v)
	}
	sort.Slice(values, func(i, j int) bool { return values[i] < values[j] })
	out := &SpaceSwitch{Default: s.Default}
	byNodes := map[string]int{}
	for _, v := range values {
		nodes := s.Packages[v]
		key := fmt.Sprint(nodes)
		if i, ok := byNodes[key]; ok {
			out.Branches[i].Values = append(out.Branches[i].Values, v)
			continue
		}
		var media []uint32
		seen := map[uint32]bool{}
		for _, n := range nodes {
			bk.collectMedia(n, seen, &media)
		}
		if len(media) == 0 {
			continue
		}
		byNodes[key] = len(out.Branches)
		out.Branches = append(out.Branches, SpaceBranch{Values: []uint32{v}, Media: media})
	}
	if len(out.Branches) == 0 {
		return nil, false
	}
	return out, true
}
