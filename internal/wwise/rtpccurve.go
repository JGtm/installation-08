// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"fmt"
	"hash/fnv"
)

// CurveRTPC is one RTPC curve as the sound manifests write it: the same JSON shape as
// vehiclesounds.EngineRTPC (`{rtpc, rtpcId, param, points:[[x,y,interp],...]}`), shared here because
// footstepsounds cannot import vehiclesounds (vehiclesounds imports footstepsounds).
type CurveRTPC struct {
	RTPC    string       `json:"rtpc,omitempty"` // the name whose FNV-1 matches RTPCID, "" when unnamed
	RTPCID  string       `json:"rtpcId"`
	Type    uint8        `json:"type"`    // 0 game parameter, 1 MIDI, 2 modulator
	Param   string       `json:"param"`   // volume, lfe, pitch_cents, lpf, hpf, or param_<n>
	Scaling uint8        `json:"scaling"` // Wwise curve scaling (2: dB-to-linear gain, 0: none)
	On      string       `json:"on"`      // node the curve sits on (the layer itself or an ancestor)
	Points  [][3]float64 `json:"points"`  // [x, y, interpolation] (AkCurveInterpolation)
}

// RTPCParamName names AkRTPC_ParameterID values 0..4 (wwiser); others stay numbered.
func RTPCParamName(p int) string {
	switch p {
	case 0:
		return "volume"
	case 1:
		return "lfe"
	case 2:
		return "pitch_cents"
	case 3:
		return "lpf"
	case 4:
		return "hpf"
	}
	return fmt.Sprintf("param_%d", p)
}

// NameID is Wwise's id of a name: FNV-1 32 of the lowercase name.
func NameID(name string) uint32 {
	h := fnv.New32()
	_, _ = h.Write([]byte(name))
	return h.Sum32()
}

// CurveRTPCs writes a node's RTPCs as manifest curves; names labels an id whose name is known.
func CurveRTPCs(on uint32, rs []RTPC, names map[uint32]string) []CurveRTPC {
	var out []CurveRTPC
	for _, r := range rs {
		e := CurveRTPC{
			RTPC:    names[r.ID],
			RTPCID:  fmt.Sprintf("%08x", r.ID),
			Type:    r.Type,
			Param:   RTPCParamName(r.Param),
			Scaling: r.Scaling,
			On:      fmt.Sprintf("%08x", on),
		}
		for _, p := range r.Points {
			e.Points = append(e.Points, [3]float64{float64(p.X), float64(p.Y), float64(p.Interp)})
		}
		out = append(out, e)
	}
	return out
}

// RTPCChain is every RTPC curve that applies to node id: its own, then each ancestor's up the
// parent chain, as manifest curves.
func (bk *Bank) RTPCChain(id uint32, names map[uint32]string) ([]CurveRTPC, error) {
	var out []CurveRTPC
	for hops := 0; id != 0 && hops < 64; hops++ {
		rs, ok, err := bk.NodeRTPCs(id)
		if err != nil {
			return nil, err
		}
		if !ok {
			break
		}
		out = append(out, CurveRTPCs(id, rs, names)...)
		parent, ok := bk.Parent(id)
		if !ok {
			break
		}
		id = parent
	}
	return out, nil
}
