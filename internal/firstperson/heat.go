// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package firstperson

import (
	"encoding/binary"
	"math"
)

// HeatRules is the decoded weap heat block, ported from infinite-library 06a0e5e.
type HeatRules struct {
	HeatPerShot             float32   `json:"heatPerShot"`
	Barrels                 []float32 `json:"barrels,omitempty"`
	RecoveryThreshold       float32   `json:"recoveryThreshold"`
	OverheatedThreshold     float32   `json:"overheatedThreshold"`
	LossPerSecond           float32   `json:"lossPerSecond"`
	OverheatedLossPerSecond float32   `json:"overheatedLossPerSecond"`
	VentingTime             float32   `json:"ventingTime"`
	VentingExitHeat         float32   `json:"ventingExitHeat"`
	WarningThreshold        float32   `json:"warningThreshold"`
	Illumination            float32   `json:"illumination"`
}

// ReadWeaponHeat reads the measured 4504-byte weap root and its barrel records.
func ReadWeaponHeat(tag []byte) (HeatRules, bool) {
	var r HeatRules
	if len(tag) < 0x50 || binary.LittleEndian.Uint32(tag) != 0x68736375 {
		return r, false
	}
	u32 := func(i int) int { return int(binary.LittleEndian.Uint32(tag[i:])) }
	deps, blocks, structs, header := u32(0x18), u32(0x1c), u32(0x20), u32(0x38)
	bt := 0x50 + deps*0x18
	st := bt + blocks*0x10
	if bt < 0x50 || st < bt || st+structs*0x20 > len(tag) || header > len(tag) {
		return r, false
	}
	block := func(i int) []byte {
		if i < 0 || i >= blocks {
			return nil
		}
		p := bt + i*0x10
		size := u32(p)
		off64 := binary.LittleEndian.Uint64(tag[p+8:])
		if off64 > uint64(len(tag)) {
			return nil
		}
		off := int(off64)
		section := binary.LittleEndian.Uint16(tag[p+6:])
		if section != 0 {
			off += header
		}
		if section == 2 {
			off += u32(0x3c)
		}
		if off < 0 || off > len(tag) || size > len(tag)-off {
			return nil
		}
		return tag[off : off+size]
	}
	rootID := -1
	for i := 0; i < structs; i++ {
		p := st + i*0x20
		if binary.LittleEndian.Uint16(tag[p+0x10:]) == 0 {
			rootID = int(int32(u32(p + 0x14)))
			break
		}
	}
	root := block(rootID)
	if len(root) != 4504 {
		return r, false
	}
	f := func(b []byte, i int) float32 { return math.Float32frombits(binary.LittleEndian.Uint32(b[i:])) }
	r = HeatRules{RecoveryThreshold: f(root, 0x900), OverheatedThreshold: f(root, 0x904), LossPerSecond: f(root, 0x910), VentingTime: f(root, 0x91c), VentingExitHeat: f(root, 0x920), Illumination: f(root, 0x924), WarningThreshold: f(root, 0x928), OverheatedLossPerSecond: f(root, 0x92c)}
	count := int(binary.LittleEndian.Uint32(root[0xcd4+16:]))
	for i := 0; i < structs; i++ {
		p := st + i*0x20
		if binary.LittleEndian.Uint16(tag[p+0x10:]) != 1 || int(int32(u32(p+0x18))) != rootID || u32(p+0x1c) != 0xcd4 {
			continue
		}
		b := block(int(int32(u32(p + 0x14))))
		if count > 0 && count <= len(b)/928 && len(b) == count*928 {
			for j := 0; j < count; j++ {
				r.Barrels = append(r.Barrels, f(b, j*928+0x2b8))
			}
		}
		break
	}
	if len(r.Barrels) > 0 {
		r.HeatPerShot = r.Barrels[0]
	}
	return r, true
}
