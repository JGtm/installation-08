// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"fmt"
	"math"
)

// RTPC is one RTPC curve a node carries in its NodeBaseParams: the game parameter (or MIDI
// controller, or modulator) that drives it, the property it drives, the curve's scaling and its
// points. Ported from the infinite-library's mapextractor/internal/himap/wwise_hirc.go
// (hircRTPC, readRTPCs, readPoints, readNodeBase), which follows wwiser's
// SetInitialRTPC_CAkParameterNodeBase_ layout for bank version 135:
//
//	u16 n x (u32 id, u8 type, u8 accum, var param, u32 curve, u8 scaling, u16 points,
//	points x (f32 from, f32 to, u32 interpolation))
type RTPC struct {
	ID      uint32 // game parameter id (FNV-1 32 of the lowercase name) when Type is 0
	Type    uint8  // 0 game parameter, 1 MIDI, 2 modulator (wwiser AkRtpcType)
	Accum   uint8
	Param   int // AkRTPC_ParameterID: 0 volume, 1 LFE, 2 pitch, 3 low-pass, 4 high-pass, ...
	Curve   uint32
	Scaling uint8 // AkCurveScaling: 0 none, 2 dB-to-linear gain (wwiser), ...
	Points  []RTPCPoint
}

// RTPCPoint is one graph point: the parameter value, the property value, and the interpolation
// kind toward the next point (AkCurveInterpolation: 0 Log3, 1 Sine, 2 Log1, 3 InvSCurve, 4 Linear,
// 5 SCurve, 6 Exp1, 7 SineRecip, 8 Exp3, 9 Constant).
type RTPCPoint struct {
	X, Y   float32
	Interp uint32
}

// SourcePlugin reports whether a sound node's source is a source plugin (plugin type 2: silence,
// tone, a synth) rather than codec media; such a node has no media to extract.
func SourcePlugin(o HircObject) bool {
	return o.Type == HircSound && len(o.Body) >= 4 && binary.LittleEndian.Uint32(o.Body)&0xf == pluginTypeSource
}

// pluginTypeSource is the plugin type of a source plugin, whose source carries its parameters
// (CAkBankMgr__LoadSource, has_param; the Library's wwise_hirc.go).
const pluginTypeSource = 2

// sourceSize is a sound node's media source record (u32 plugin, u8 stream type, u32 media id,
// u32 in-memory size, u8 bits).
const sourceSize = 14

// NodeRTPCs reads a node's own RTPC list (the last field of NodeBaseParams) for a sound,
// random/sequence, switch, actor-mixer or layer node. ok is false for any other object type.
func NodeRTPCs(o HircObject) (rtpcs []RTPC, ok bool, err error) {
	c, ok := nodeCursor(o)
	if !ok {
		return nil, false, nil
	}
	c.nodeBaseToRTPCs()
	rtpcs = c.rtpcs()
	if c.err != nil {
		return nil, true, fmt.Errorf("node %08x (type %d): %w", o.ID, o.Type, c.err)
	}
	return rtpcs, true, nil
}

// nodeCursor is a cursor at the start of a node's NodeBaseParams: after a sound's media source
// record (and a source plugin's parameters); at the body's start for a random/sequence, switch,
// actor-mixer or layer node. ok is false for any other object type.
func nodeCursor(o HircObject) (*cursor, bool) {
	c := &cursor{b: o.Body}
	switch o.Type {
	case HircSound:
		plugin := c.u32()
		c.skip(sourceSize - 4)
		if plugin&0xf == pluginTypeSource {
			c.skip(int(c.u32()))
		}
	case HircRandomSeq, HircSwitch, HircActorMix, HircLayer:
	default:
		return nil, false
	}
	return c, true
}

// NodeAuxBits reads a node's aux byte (see nodeBaseToAux). ok is false for an object type that
// has no NodeBaseParams or a body too short to reach the byte.
func NodeAuxBits(o HircObject) (bits uint8, ok bool) {
	c, ok := nodeCursor(o)
	if !ok {
		return 0, false
	}
	bits = c.nodeBaseToAux()
	return bits, c.err == nil
}

// cursor reads the fields of an object body in order; the first read past the end sets err.
type cursor struct {
	b   []byte
	p   int
	err error
}

func (c *cursor) take(n int) []byte {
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

func (c *cursor) skip(n int) { c.take(n) }

func (c *cursor) u8() uint8 {
	if s := c.take(1); s != nil {
		return s[0]
	}
	return 0
}

func (c *cursor) u16() uint16 {
	if s := c.take(2); s != nil {
		return binary.LittleEndian.Uint16(s)
	}
	return 0
}

func (c *cursor) u32() uint32 {
	if s := c.take(4); s != nil {
		return binary.LittleEndian.Uint32(s)
	}
	return 0
}

// count reads a u32 count of items of at least min bytes each, refusing one the body cannot hold.
func (c *cursor) count(min int) int {
	n := int(c.u32())
	if c.err == nil && n*min > len(c.b)-c.p {
		c.err = fmt.Errorf("count %d at +%#x does not fit %d bytes", n, c.p-4, len(c.b)-c.p)
		return 0
	}
	return n
}

// varint reads Wwise's 7-bit variable-length integer (most significant group first).
func (c *cursor) varint() int {
	if c.err != nil {
		return 0
	}
	v := 0
	for i := 0; c.p+i < len(c.b) && i < 4; i++ {
		x := c.b[c.p+i]
		v = v<<7 | int(x&0x7f)
		if x&0x80 == 0 {
			c.p += i + 1
			return v
		}
	}
	c.err = fmt.Errorf("variable-length integer at +%#x does not read", c.p)
	return 0
}

// nodeBaseToRTPCs reads NodeBaseParams up to (not including) its RTPC list: FX, attachment
// override, bus, parent, priority bits, props and ranged props, positioning, aux, advanced
// settings and the state chunk (the Library's readNodeBase).
func (c *cursor) nodeBaseToRTPCs() {
	if aux := c.nodeBaseToAux(); aux&(1<<3) != 0 {
		c.skip(16)
	}
	c.u32()   // reflections aux bus
	c.skip(6) // advanced settings
	c.stateChunk()
}

// nodeBaseToAux reads NodeBaseParams up to and including its aux byte (bit 0 overrides the
// parent's game-defined aux sends, bit 1 uses them, bit 2 overrides the user aux sends, bit 3
// carries four user aux buses; wwiser's names) and returns that byte.
func (c *cursor) nodeBaseToAux() uint8 {
	c.u8() // override parent FX
	if n := int(c.u8()); n > 0 {
		c.skip(1 + 7*n)
	}
	c.u8()    // override attachment params
	c.skip(8) // override bus, direct parent
	c.u8()    // priority bits
	n := int(c.u8())
	c.skip(5 * n) // props: n ids, n values
	n = int(c.u8())
	c.skip(9 * n) // ranged props: n ids, n x (min, max)
	c.positioning()
	return c.u8()
}

// positioning skips the positioning parameters (CAkParameterNodeBase__SetPositioningParams, the
// version > 129 branch), shared by nodes and buses.
func (c *cursor) positioning() {
	if bits := c.u8(); bits&1 != 0 && bits&2 != 0 {
		c.u8() // 3D bits
		if (bits>>5)&3 != 0 {
			c.skip(5) // path mode, transition time
			c.skip(16 * c.count(16))
			m := c.count(8)
			c.skip(8 * m)
			c.skip(12 * m)
		}
	}
}

// stateChunk skips a state chunk: the varint list of state properties (varint id, u8
// accumulation, u8 inDb: no value, v135) and the varint list of groups (u32 group, u8 sync,
// varint count x (u32 state, u32 state instance)).
func (c *cursor) stateChunk() {
	for range c.varint() {
		c.varint()
		c.skip(2)
	}
	groups := c.varint()
	for i := 0; i < groups && c.err == nil; i++ {
		c.u32() // group
		c.u8()  // sync type
		k := c.varint()
		c.skip(8 * k)
	}
}

// rtpcs reads an RTPC list (u16 count).
func (c *cursor) rtpcs() []RTPC {
	n := int(c.u16())
	var out []RTPC
	for i := 0; i < n && c.err == nil; i++ {
		r := RTPC{ID: c.u32(), Type: c.u8(), Accum: c.u8()}
		r.Param = c.varint()
		r.Curve = c.u32()
		r.Scaling = c.u8()
		k := int(c.u16())
		if k*12 > len(c.b)-c.p {
			c.err = fmt.Errorf("%d curve points at +%#x do not fit", k, c.p)
			break
		}
		for j := 0; j < k; j++ {
			r.Points = append(r.Points, RTPCPoint{
				X:      math.Float32frombits(c.u32()),
				Y:      math.Float32frombits(c.u32()),
				Interp: c.u32(),
			})
		}
		out = append(out, r)
	}
	return out
}

// NodeRTPCs reads node id's own RTPC list; ok is false when the bank holds no such node or the
// node is not of a type that carries NodeBaseParams.
func (bk *Bank) NodeRTPCs(id uint32) ([]RTPC, bool, error) {
	o, found := bk.object(id)
	if !found {
		return nil, false, nil
	}
	return NodeRTPCs(o)
}

// Parent returns a node's direct parent id (0 at the top of the hierarchy, false when the bank
// holds no such node of a NodeBaseParams type).
func (bk *Bank) Parent(id uint32) (uint32, bool) {
	o, found := bk.object(id)
	if !found {
		return 0, false
	}
	parent, _, _, ok := nodeBase(o)
	return parent, ok
}
