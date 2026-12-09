// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"math"
	"testing"
)

// rtpcBody builds a v135 NodeBaseParams with one prop, a state chunk with one group, and the
// given RTPC list bytes (the layout the Library's readNodeBase reads).
func rtpcBody(rtpcs []byte) []byte {
	var b []byte
	u32 := func(v uint32) { b = binary.LittleEndian.AppendUint32(b, v) }
	b = append(b, 0, 0) // FX override, FX count 0
	b = append(b, 0)    // override attachment params
	u32(0x11)           // override bus
	u32(0x22)           // direct parent
	b = append(b, 0)    // priority bits
	b = append(b, 1, 0) // props: one id (volume)
	u32(math.Float32bits(-3))
	b = append(b, 0)                  // ranged props: none
	b = append(b, 0)                  // positioning bits: not overridden
	b = append(b, 0)                  // aux bits
	u32(0)                            // reflections aux bus
	b = append(b, make([]byte, 6)...) // advanced settings
	b = append(b, 0)                  // state props: none
	b = append(b, 1)                  // state groups: one
	u32(0x33)                         // group
	b = append(b, 0, 1)               // sync type, one state
	u32(0x44)
	u32(0x55)
	return append(b, rtpcs...)
}

func TestNodeRTPCsReadsCurvesOnARandomContainer(t *testing.T) {
	var r []byte
	u32 := func(v uint32) { r = binary.LittleEndian.AppendUint32(r, v) }
	f32 := func(v float32) { u32(math.Float32bits(v)) }
	r = binary.LittleEndian.AppendUint16(r, 1)
	u32(0x4bc9542c)     // veh_rpm
	r = append(r, 0, 0) // game parameter, accumulation
	r = append(r, 2)    // param: pitch (varint)
	u32(0x99)           // curve id
	r = append(r, 0)    // scaling none
	r = binary.LittleEndian.AppendUint16(r, 3)
	f32(0)
	f32(0)
	u32(4)
	f32(0.75)
	f32(1200)
	u32(4)
	f32(1)
	f32(1200)
	u32(4)
	o := HircObject{Type: HircRandomSeq, ID: 0x279ced7e, Body: append(rtpcBody(r), 0xde, 0xad)}
	got, ok, err := NodeRTPCs(o)
	if err != nil || !ok {
		t.Fatalf("NodeRTPCs: ok=%v err=%v", ok, err)
	}
	if len(got) != 1 {
		t.Fatalf("got %d rtpcs, want 1", len(got))
	}
	g := got[0]
	if g.ID != 0x4bc9542c || g.Param != 2 || g.Scaling != 0 || g.Curve != 0x99 || len(g.Points) != 3 {
		t.Fatalf("rtpc = %+v", g)
	}
	if g.Points[1] != (RTPCPoint{X: 0.75, Y: 1200, Interp: 4}) {
		t.Fatalf("point 1 = %+v", g.Points[1])
	}
}

func TestNodeRTPCsSkipsASourcePluginsParams(t *testing.T) {
	var b []byte
	b = binary.LittleEndian.AppendUint32(b, 0x01a01052) // plugin id, type 2 (source)
	b = append(b, make([]byte, sourceSize-4)...)
	b = binary.LittleEndian.AppendUint32(b, 3)
	b = append(b, 1, 2, 3) // plugin params
	b = append(b, rtpcBody([]byte{0, 0})...)
	o := HircObject{Type: HircSound, ID: 0x1a4a7bfe, Body: b}
	if !SourcePlugin(o) {
		t.Fatal("SourcePlugin = false")
	}
	got, ok, err := NodeRTPCs(o)
	if err != nil || !ok || len(got) != 0 {
		t.Fatalf("NodeRTPCs = %v, %v, %v", got, ok, err)
	}
}
