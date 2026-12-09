// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"math"
	"testing"
)

// auxNode is a v135 actor-mixer body up to its aux byte: no FX, no attachment override, no output
// bus, the parent, priority bits, the game aux send volume (when send is not NaN), no ranged
// props, no positioning, then the aux byte.
func auxNode(parent uint32, send float32, aux byte) []byte {
	b := []byte{0, 0, 0}
	b = binary.LittleEndian.AppendUint32(b, 0)
	b = binary.LittleEndian.AppendUint32(b, parent)
	b = append(b, 0)
	if math.IsNaN(float64(send)) {
		b = append(b, 0)
	} else {
		b = append(b, 1, PropGameAuxSend)
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(send))
	}
	return append(b, 0, 0, aux)
}

func auxBank(nodes map[uint32][]byte) *Bank {
	bk := &Bank{Objects: map[uint32]HircObject{}}
	for id, body := range nodes {
		bk.Objects[id] = HircObject{Type: HircActorMix, ID: id, Body: body}
	}
	return bk
}

func TestGameAuxOfNearestOverrideElseRoot(t *testing.T) {
	nan := float32(math.NaN())
	cases := []struct {
		name    string
		nodes   map[uint32][]byte
		on      bool
		decider uint32
		sendDB  float64
	}{
		{
			// The root uses the sends, a node between overrides them off: off.
			name: "override off below an on root",
			nodes: map[uint32][]byte{
				1: auxNode(2, 5, 0),
				2: auxNode(3, nan, AuxOverrideGame),
				3: auxNode(0, 2, AuxOverrideGame|AuxUseGame),
			},
			on: false, decider: 2,
		},
		{
			// No override anywhere: the root decides (on), the send sums the chain.
			name: "no override takes the root",
			nodes: map[uint32][]byte{
				1: auxNode(2, 3, AuxUseGame), // bit 1 without the override bit decides nothing
				2: auxNode(3, nan, 0),
				3: auxNode(0, 2, AuxUseGame),
			},
			on: true, decider: 3, sendDB: 5,
		},
		{
			// 0x17 is present on every node, bit 1 is clear on the deciding root: off.
			name: "send volume without bit 1 is off",
			nodes: map[uint32][]byte{
				1: auxNode(2, 18, 0),
				2: auxNode(0, 5, 1<<2), // override user aux only (the grenade root's aux byte 4)
			},
			on: false, decider: 2,
		},
		{
			// The nearest override wins over a farther one.
			name: "nearest override wins",
			nodes: map[uint32][]byte{
				1: auxNode(2, nan, AuxOverrideGame|AuxUseGame),
				2: auxNode(0, nan, AuxOverrideGame),
			},
			on: true, decider: 1,
		},
	}
	for _, c := range cases {
		ga, ok := auxBank(c.nodes).GameAuxOf(1)
		if !ok || ga.On != c.on || ga.Decider != c.decider || (c.on && ga.SendDB != c.sendDB) {
			t.Errorf("%s: %+v ok=%v, want on=%v decider=%d send=%v", c.name, ga, ok, c.on, c.decider, c.sendDB)
		}
	}
	if _, ok := auxBank(nil).GameAuxOf(1); ok {
		t.Error("a missing node reads")
	}
}

func TestMediaMixReverbDBOnlyWhenOn(t *testing.T) {
	if (MediaMix{GameAuxSendDB: 18}).ReverbDB() != nil {
		t.Error("an off chain carries a send")
	}
	if v := (MediaMix{GameAux: true, GameAuxSendDB: 5}).ReverbDB(); v == nil || *v != 5 {
		t.Errorf("on chain: %v", v)
	}
}
