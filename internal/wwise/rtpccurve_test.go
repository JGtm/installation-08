// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"encoding/binary"
	"math"
	"testing"
)

// TestBanditClickClipcountCurve: the Bandit's first-person click layer (sound 10e48503, shot tag
// 781c84c6, event 09759e99) carries a weapon_clipcount (06e3a277) volume curve, scaling 2, whose
// points (libtool sound 781c84c6 -tree) come through RTPC reading and the manifest shape. The
// interpolation kind (4, linear) is the fixture's own: libtool's tree does not print it.
func TestBanditClickClipcountCurve(t *testing.T) {
	if got := NameID("weapon_clipcount"); got != 0x06e3a277 {
		t.Fatalf("NameID(weapon_clipcount) = %08x, want 06e3a277", got)
	}
	pts := [][2]float32{{-1, 0.37}, {6.85, -0.5}, {6.85, -1}, {50.81, -1}, {60, -1}}
	// The RTPC list as NodeBaseParams ends: u16 count, then id, type, accum, param, curve,
	// scaling, u16 points, points.
	var b []byte
	b = binary.LittleEndian.AppendUint16(b, 1)
	b = binary.LittleEndian.AppendUint32(b, 0x06e3a277)
	b = append(b, 0, 0, 0) // game parameter, accum, param 0 (volume)
	b = binary.LittleEndian.AppendUint32(b, 1)
	b = append(b, 2)
	b = binary.LittleEndian.AppendUint16(b, uint16(len(pts)))
	for _, p := range pts {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(p[0]))
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(p[1]))
		b = binary.LittleEndian.AppendUint32(b, 4)
	}
	c := &cursor{b: b}
	rs := c.rtpcs()
	if c.err != nil || len(rs) != 1 {
		t.Fatalf("rtpcs: %v, %d curves", c.err, len(rs))
	}
	got := CurveRTPCs(0x10e48503, rs, map[uint32]string{0x06e3a277: "weapon_clipcount"})
	e := got[0]
	if e.RTPC != "weapon_clipcount" || e.RTPCID != "06e3a277" || e.Param != "volume" || e.Scaling != 2 || e.On != "10e48503" {
		t.Fatalf("curve = %+v", e)
	}
	if len(e.Points) != len(pts) {
		t.Fatalf("%d points, want %d", len(e.Points), len(pts))
	}
	for i, p := range pts {
		if e.Points[i][0] != float64(p[0]) || e.Points[i][1] != float64(p[1]) || e.Points[i][2] != 4 {
			t.Fatalf("point %d = %v, want %v", i, e.Points[i], p)
		}
	}
}
