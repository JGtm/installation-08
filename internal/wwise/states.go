// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"fmt"
	"math"
)

// HircState is a State object (HIRC type 1): the property values one state of a state group sets
// on the nodes and buses whose state chunks name it.
const HircState = 1

// AkRTPC_ParameterID ids (v135) of the properties a state chunk and a State object carry. A state
// chunk's property ids and a State object's value ids are in this space, NOT AkPropID: the two
// agree only for 0x00 to 0x05 (wwiser; the Library's akRTPCParameterID135Names, fix d904b030).
const (
	StateVolume          = 0x00
	StateLFE             = 0x01
	StatePitch           = 0x02
	StateLPF             = 0x03
	StateHPF             = 0x04
	StateBusVolume       = 0x05
	StateInitialDelay    = 0x06
	StateMakeUpGain      = 0x07
	StateMuteRatio       = 0x0e
	StatePriority        = 0x11
	StateOutputBusVolume = 0x2b
)

// StateParamName names an AkRTPC_ParameterID a state sets (the ids above); others stay numbered.
func StateParamName(p int) string {
	switch p {
	case StateVolume:
		return "volume"
	case StateLFE:
		return "lfe"
	case StatePitch:
		return "pitch_cents"
	case StateLPF:
		return "lpf"
	case StateHPF:
		return "hpf"
	case StateBusVolume:
		return "bus_volume"
	case StateInitialDelay:
		return "initial_delay"
	case StateMakeUpGain:
		return "makeup_gain"
	case StateMuteRatio:
		return "mute_ratio"
	case StatePriority:
		return "priority"
	case StateOutputBusVolume:
		return "output_bus_volume"
	}
	return fmt.Sprintf("param_%d", p)
}

// StateOffset is one property value a state of a group sets on a node or a bus: the group, the
// state, the property (AkRTPC_ParameterID) and its value (dB for the volumes, LPF/HPF in Wwise's
// 0-100 filter units, MuteRatio 0..1 where 0 mutes, wwiser).
type StateOffset struct {
	On    uint32 // the node or bus whose state chunk names the state
	Group uint32
	State uint32
	Param int
	Value float32
}

// stateGroup is one group of a state chunk: the group and its (state, state instance) pairs.
type stateGroup struct {
	group  uint32
	states [][2]uint32
}

// readStateChunk reads a state chunk (CAkStateAware__ReadStateChunk, v135): the varint list of
// state properties (varint id, u8 accumulation, u8 inDb: no value), then the varint list of groups
// (u32 group, u8 sync type, varint count x (u32 state, u32 state instance)). The values live in
// the State objects (HircState) the state instance ids name.
func (c *cursor) readStateChunk() []stateGroup {
	for range c.varint() {
		c.varint()
		c.skip(2)
	}
	n := c.varint()
	var out []stateGroup
	for i := 0; i < n && c.err == nil; i++ {
		g := stateGroup{group: c.u32()}
		c.u8() // sync type
		k := c.varint()
		if c.err == nil && k*8 > len(c.b)-c.p {
			c.err = fmt.Errorf("%d states at +%#x do not fit", k, c.p)
			break
		}
		for j := 0; j < k; j++ {
			g.states = append(g.states, [2]uint32{c.u32(), c.u32()})
		}
		out = append(out, g)
	}
	return out
}

// ParseStateObject reads a State object's body (the Library's readHircState, 512e37f9): u16 n,
// n x u16 property ids (AkRTPC_ParameterID), n x f32 values.
func ParseStateObject(o HircObject) (map[int]float32, error) {
	b := o.Body
	if len(b) < 2 {
		return nil, fmt.Errorf("state %08x: body of %d bytes", o.ID, len(b))
	}
	n := int(binary.LittleEndian.Uint16(b))
	if len(b) != 2+6*n {
		return nil, fmt.Errorf("state %08x: %d properties do not fill %d bytes", o.ID, n, len(b))
	}
	out := make(map[int]float32, n)
	for i := 0; i < n; i++ {
		id := int(binary.LittleEndian.Uint16(b[2+2*i:]))
		out[id] = math.Float32frombits(binary.LittleEndian.Uint32(b[2+2*n+4*i:]))
	}
	return out, nil
}

// stateObject looks a State object up: this bank's own, its linked siblings', then the bus lookup
// (the init bank), each only when the object found is a State.
func (bk *Bank) stateObject(id uint32) (HircObject, bool) {
	if o, ok := bk.ByType[HircState][id]; ok {
		return o, true
	}
	if o, ok := bk.linked[id]; ok && o.Type == HircState {
		return o, true
	}
	if bk.busLookup != nil {
		if o, ok := bk.busLookup(id); ok && o.Type == HircState {
			return o, true
		}
	}
	return HircObject{}, false
}

// resolveStates turns a chunk's groups into offsets, one per property each State object sets, in
// the chunk's order (properties by id). A state whose State object no bank holds sets nothing.
func (bk *Bank) resolveStates(on uint32, gs []stateGroup) []StateOffset {
	var out []StateOffset
	for _, g := range gs {
		for _, s := range g.states {
			o, ok := bk.stateObject(s[1])
			if !ok {
				continue
			}
			vals, err := ParseStateObject(o)
			if err != nil {
				continue
			}
			for p := 0; p < 0x100; p++ {
				if v, ok := vals[p]; ok {
					out = append(out, StateOffset{On: on, Group: g.group, State: s[0], Param: p, Value: v})
				}
			}
		}
	}
	return out
}

// NodeStates reads the state offsets a hierarchy node's own state chunk names. ok is false for an
// object that is not a node of a NodeBaseParams type.
func (bk *Bank) NodeStates(id uint32) (offs []StateOffset, ok bool, err error) {
	o, found := bk.object(id)
	if !found {
		return nil, false, nil
	}
	c, ok := nodeCursor(o)
	if !ok {
		return nil, false, nil
	}
	if aux := c.nodeBaseToAux(); aux&(1<<3) != 0 {
		c.skip(16)
	}
	c.u32()   // reflections aux bus
	c.skip(6) // advanced settings
	gs := c.readStateChunk()
	if c.err != nil {
		return nil, true, fmt.Errorf("node %08x (type %d): %w", o.ID, o.Type, c.err)
	}
	return bk.resolveStates(id, gs), true, nil
}

// BusStates resolves a bus's state chunk (Bus.stateGroups, read by ReadBus) into offsets.
func (bk *Bank) BusStates(b Bus) []StateOffset { return bk.resolveStates(b.ID, b.stateGroups) }

// Which state of a group is live is the viewer's one table (web liveStates.ts): it depends on the
// match and the view, so no state offset is folded into a take's level here.

// ChainStateOffsets lists every state offset a hierarchy node's chain carries: each node of its
// parent chain (the node first), then each bus of its output bus chain up to the master.
func (bk *Bank) ChainStateOffsets(node uint32) []StateOffset {
	var out []StateOffset
	seen := map[uint32]bool{}
	var bus uint32
	for cur := node; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.object(cur)
		if !ok {
			break
		}
		parent, b, _, ok := nodeBase(o)
		if !ok {
			break
		}
		offs, _, _ := bk.NodeStates(cur)
		out = append(out, offs...)
		if bus == 0 {
			bus = b
		}
		cur = parent
	}
	seen = map[uint32]bool{}
	for cur := bus; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.busObject(cur)
		if !ok {
			break
		}
		b, err := ReadBus(o, bk.Version)
		if err != nil {
			break
		}
		out = append(out, bk.BusStates(b)...)
		cur = b.Parent
	}
	return out
}
