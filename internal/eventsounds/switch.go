// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package eventsounds

import (
	"encoding/binary"
	"fmt"
	"sort"

	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

// switch.go reads a Wwise switch container's own fields (GroupType, Group, Default switch value,
// and its packages: which child node(s) play for each value) directly from the raw HIRC object
// body (wwise.Bank.Object), the same NodeBaseParams + AkSwitchCntr layout the infinite-library's
// mapextractor/internal/himap/wwise_hirc.go (readNodeBase, readSwitch) already decodes for its
// own sound planner — ported here read-only (this package does not touch internal/wwise/bank.go,
// owned by another builder) because bank.go exports Children/Object/NodeMedia for a node's
// CHILDREN, never which child a switch container's DEFAULT value actually picks (a switch
// container's packages are a value-to-node map, not exposed by any existing exported method).
//
// Used for Dynamo's detonation event (adc6fe39, snd! c6633ffc): its layer container's one switch
// child (acoustic_space_type, default 41340480) must resolve to exactly ONE of its two packages'
// branches, never both merged into one pool.

// switchCursor reads sequential fields from a HIRC object body, erroring (not panicking) past the
// end — the same discipline the Library's own hircCursor uses.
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

// varint reads a Wwise 7-bit-per-byte variable length integer (big-endian bit order, forward byte
// order — ported from the Library's wwiseVarInt, mapextractor/internal/himap/wwise_bnk.go).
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

// skipProps skips a node's property bundle and its ranged-modifiers bundle (NodeBaseParams'
// AkPropBundle, then RANGED_MODIFIERS): u8 count, that many u8 ids, that many u32 values, twice.
func (c *switchCursor) skipProps() {
	n := int(c.u8())
	c.skip(n)
	c.skip(n * 4)
	n = int(c.u8())
	c.skip(n)
	c.skip(n * 8) // ranged: two u32 (min, max) per id
}

// skipPositioning skips CAkParameterNodeBase's positioning params (version > 129 branch): a byte
// of flags gates everything else, a second byte of 3D bits gates a path and a list of cone/cursor
// points.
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

// skipStateChunk skips the state chunk (state properties this node reacts to, not what selects
// it — a switch container's own selection is its own fields, read separately).
func (c *switchCursor) skipStateChunk() {
	for range c.varint() {
		c.varint()
		c.skip(2)
	}
	n := c.varint()
	for i := 0; i < n && c.err == nil; i++ {
		c.u32() // group
		c.u8()  // sync type
		k := c.varint()
		c.skip(8 * k) // each: u32 state, u32 state instance
	}
}

// skipRTPCs skips an RTPC list (u16 count, each a variable-length record ending in a point list).
func (c *switchCursor) skipRTPCs() {
	n := int(binary.LittleEndian.Uint16(c.take(2)))
	for i := 0; i < n && c.err == nil; i++ {
		c.skip(4) // RTPC id
		c.skip(2) // type, accumulation
		c.varint()
		c.skip(5) // curve id, scaling
		pts := int(binary.LittleEndian.Uint16(c.take(2)))
		c.skip(12 * pts)
	}
}

// skipNodeBase skips NodeBaseParams in full, positioning it right before a switch container's own
// fields (GroupType, Group, Default, Continuous) — the same sequence readNodeBase in the
// Library's wwise_hirc.go reads, ported to skip rather than capture (this package only needs what
// comes after it).
func (c *switchCursor) skipNodeBase() {
	c.u8() // override parent FX
	if n := int(c.u8()); n > 0 {
		c.skip(1 + 7*n)
	}
	c.u8()    // override attachment params
	c.skip(8) // OverrideBusId, DirectParentID
	c.u8()    // priority bits
	c.skipProps()
	c.skipPositioning()
	if aux := c.u8(); aux&(1<<3) != 0 {
		c.skip(16)
	}
	c.u32()   // reflections aux bus
	c.skip(6) // advanced settings
	c.skipStateChunk()
	c.skipRTPCs()
}

// switchPackage is one switch value and the node ids that play for it.
type switchPackage struct {
	Value uint32
	Nodes []uint32
}

// switchDefault is a switch container's own fields: its group, its default switch value, and the
// node ids each value's package plays.
type switchDefault struct {
	Group    uint32
	Default  uint32
	Packages []switchPackage
}

// readSwitchContainer reads a HircSwitch object's body (after its HIRC id, same as every other
// HircObject.Body this package reads) into its switch fields. err is non-nil only when the body
// does not hold a well-formed switch container (a format this code does not expect), never for a
// value or package list that is simply empty.
func readSwitchContainer(body []byte) (switchDefault, error) {
	c := &switchCursor{b: body}
	c.skipNodeBase()
	s := switchDefault{}
	c.u8() // GroupType (switch vs. state group — not needed: Group/Default already disambiguate)
	s.Group = c.u32()
	s.Default = c.u32()
	c.u8() // Continuous
	// The children list immediately after Continuous: u32 count, then that many u32 ids (not
	// needed here — the packages below give the value-to-node map directly).
	n := c.count(4)
	c.skip(4 * n)
	pkgCount := c.count(8)
	for i := 0; i < pkgCount && c.err == nil; i++ {
		p := switchPackage{Value: c.u32()}
		k := c.count(4)
		for j := 0; j < k && c.err == nil; j++ {
			p.Nodes = append(p.Nodes, c.u32())
		}
		s.Packages = append(s.Packages, p)
	}
	if c.err != nil {
		return switchDefault{}, c.err
	}
	return s, nil
}

// defaultNodes returns the node ids the switch container's own default value plays, or nil if no
// package matches it (a malformed or not-yet-seen shape — the caller treats this as missing,
// never guesses a branch by name).
func (s switchDefault) defaultNodes() []uint32 {
	for _, p := range s.Packages {
		if p.Value == s.Default {
			return p.Nodes
		}
	}
	return nil
}

// splitNode returns the simultaneous parts a raw hierarchy node plays, each its own node: the
// node's branches (for a switch container, its own DEFAULT value's package only, as
// resolveNodeMedia reads it; else the node itself), with every branch that is a LAYER container
// replaced by its direct children (a layer container plays all its children at once, so each is a
// layer of its own, never pooled with its siblings as alternatives). Used by Layer.Split: the
// grenade detonations' switch 0957ada1 (Frag) resolves to layer container 2fc579fc, whose two
// random containers 0670612d and 134b2cdb play together. nil when the switch's default value has
// no package (never a branch guessed).
func splitNode(bank *wwise.Bank, node uint32) ([]uint32, error) {
	obj, ok := bank.Object(node)
	if !ok {
		return nil, nil
	}
	branches := []uint32{node}
	if obj.Type == wwise.HircSwitch {
		sw, err := readSwitchContainer(obj.Body)
		if err != nil {
			return nil, err
		}
		branches = sw.defaultNodes()
	}
	var out []uint32
	for _, b := range branches {
		if o, ok := bank.Object(b); ok && o.Type == wwise.HircLayer {
			out = append(out, bank.Children(b)...)
			continue
		}
		out = append(out, b)
	}
	return out, nil
}

// spacePart is one simultaneous part of an acoustic space switch's branch (splitSpaceNode): its
// node and the switch values that select the branch it belongs to.
type spacePart struct {
	node   uint32
	values []uint32
}

// splitSpaceNode is splitNode for a switch container on acoustic_space_type
// (wwise.AcousticSpaceGroup): EVERY branch, not the default's only, each split the same way into
// its simultaneous parts, each part tagged with the values that select its branch (values that
// play the same node list share a branch, visited in ascending order), plus the switch's default
// value. The game picks the branch by the acoustic zone the sound plays in (the Library,
// 2026-12-07); the viewer does the same (layeredSound.ts). ok is false for any other node or
// group: the caller keeps splitNode's default-branch rule.
func splitSpaceNode(bank *wwise.Bank, node uint32) (parts []spacePart, def uint32, ok bool, err error) {
	obj, found := bank.Object(node)
	if !found || obj.Type != wwise.HircSwitch {
		return nil, 0, false, nil
	}
	sw, err := readSwitchContainer(obj.Body)
	if err != nil {
		return nil, 0, false, err
	}
	if sw.Group != wwise.AcousticSpaceGroup {
		return nil, 0, false, nil
	}
	pkgs := append([]switchPackage(nil), sw.Packages...)
	sort.Slice(pkgs, func(i, j int) bool { return pkgs[i].Value < pkgs[j].Value })
	var order []string
	byNodes := map[string][]uint32{}
	nodesOf := map[string][]uint32{}
	for _, p := range pkgs {
		if len(p.Nodes) == 0 {
			continue
		}
		key := fmt.Sprint(p.Nodes)
		if _, seen := byNodes[key]; !seen {
			order = append(order, key)
			nodesOf[key] = p.Nodes
		}
		byNodes[key] = append(byNodes[key], p.Value)
	}
	for _, key := range order {
		for _, b := range nodesOf[key] {
			children := []uint32{b}
			if o, found := bank.Object(b); found && o.Type == wwise.HircLayer {
				children = bank.Children(b)
			}
			for _, c := range children {
				parts = append(parts, spacePart{node: c, values: byNodes[key]})
			}
		}
	}
	return parts, sw.Default, len(parts) > 0, nil
}

// resolveNodeMedia returns the media a raw hierarchy node reaches: directly through
// wwise.Bank.NodeMedia for an ordinary node, or, when the node is itself a switch container,
// through its own DEFAULT value's branch only (readSwitchContainer + defaultNodes — never every
// branch merged, never a branch picked by name). An id this bank does not hold, or a switch
// container whose default value has no matching package, returns no media and no error (the
// caller then records the layer, and the whole sound, as missing — the same "never guess"
// contract filterMedia and mediaBytes already follow).
func resolveNodeMedia(bank *wwise.Bank, node uint32) ([]uint32, error) {
	obj, ok := bank.Object(node)
	if !ok {
		return nil, nil
	}
	if obj.Type != wwise.HircSwitch {
		return bank.NodeMedia(node), nil
	}
	sw, err := readSwitchContainer(obj.Body)
	if err != nil {
		return nil, err
	}
	branches := sw.defaultNodes()
	if len(branches) == 0 {
		return nil, nil
	}
	var out []uint32
	for _, b := range branches {
		out = append(out, bank.NodeMedia(b)...)
	}
	return out, nil
}
