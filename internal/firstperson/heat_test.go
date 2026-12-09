// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package firstperson

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestWeaponHeat(t *testing.T) {
	const header = 0x50 + 2*0x10 + 2*0x20
	b := make([]byte, header+4504+928)
	u := binary.LittleEndian
	u.PutUint32(b, 0x68736375)
	u.PutUint32(b[0x1c:], 2)
	u.PutUint32(b[0x20:], 2)
	u.PutUint32(b[0x38:], header)
	for i, size := range []int{4504, 928} {
		p := 0x50 + i*0x10
		u.PutUint32(b[p:], uint32(size))
		u.PutUint16(b[p+6:], 1)
		if i == 1 {
			u.PutUint64(b[p+8:], 4504)
		}
	}
	st := 0x50 + 2*0x10 + 0x20
	u.PutUint16(b[st+0x10:], 1)
	u.PutUint32(b[st+0x14:], 1)
	u.PutUint32(b[st+0x1c:], 0xcd4)
	root := b[header : header+4504]
	for off, v := range map[int]float32{0x900: 0.02, 0x904: 1, 0x910: 0.02, 0x91c: 0.2, 0x920: 0.02, 0x928: 0.5, 0x92c: 0.35} {
		u.PutUint32(root[off:], math.Float32bits(v))
	}
	u.PutUint32(root[0xcd4+16:], 1)
	u.PutUint32(b[header+4504+0x2b8:], math.Float32bits(0.165))
	r, ok := ReadWeaponHeat(b)
	if !ok || r.HeatPerShot != 0.165 || len(r.Barrels) != 1 || r.RecoveryThreshold != 0.02 || r.OverheatedThreshold != 1 || r.LossPerSecond != 0.02 || r.VentingTime != 0.2 || r.VentingExitHeat != 0.02 || r.WarningThreshold != 0.5 || r.OverheatedLossPerSecond != 0.35 {
		t.Fatalf("rules: %+v, ok %v", r, ok)
	}
	encoded, err := json.Marshal(WeaponEntry{Weapon: "2cf2bfd1", Heat: &r})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(encoded), `"heat":{"heatPerShot":0.165`) || !strings.Contains(string(encoded), `"overheatedThreshold":1`) {
		t.Fatal(string(encoded))
	}
	encoded, _ = json.Marshal(WeaponEntry{})
	if strings.Contains(string(encoded), `"heat"`) {
		t.Fatal(string(encoded))
	}
	if _, ok := ReadWeaponHeat(b[:50]); ok {
		t.Fatal("accepted truncated tag")
	}
}
