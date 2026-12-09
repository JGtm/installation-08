// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package audiomix

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

type w struct{ bytes.Buffer }

func (b *w) u8(v uint8)    { b.WriteByte(v) }
func (b *w) u16(v uint16)  { _ = binary.Write(&b.Buffer, binary.LittleEndian, v) }
func (b *w) u32(v uint32)  { _ = binary.Write(&b.Buffer, binary.LittleEndian, v) }
func (b *w) f32(v float32) { b.u32(math.Float32bits(v)) }

type pt struct {
	x, y   float32
	interp uint32
}

// busBody writes a v135 bus body: parent (and device shareset on a master), one BusVolume prop,
// no positioning or aux, an FX slot when fx != 0, one RTPC and an empty state chunk.
func busBody(parent uint32, busVol float32, fx uint32, rtpc uint32, accum uint8, param uint8, scaling uint8, pts []pt) []byte {
	var b w
	b.u32(parent)
	if parent == 0 {
		b.u32(0xdeadbeef) // device shareset
	}
	b.u8(1)
	b.u8(wwise.PropBusVolume)
	b.f32(busVol)
	b.u8(0)  // positioning
	b.u8(0)  // aux
	b.u32(0) // reflections
	b.u8(0)
	b.u16(0)
	b.u32(0)
	b.u8(2)  // HDR flags
	b.u32(0) // recovery
	b.f32(0) // max duck
	b.u32(0) // ducks
	if fx != 0 {
		b.u8(1)
		b.u8(0) // bypass bits
		b.u8(1)
		b.u32(fx)
		b.u8(1)
		b.u8(0)
	} else {
		b.u8(0)
	}
	b.u32(0) // mixer
	b.u8(0)
	b.u8(0) // override attachment
	b.u16(1)
	b.u32(rtpc)
	b.u8(0) // game parameter
	b.u8(accum)
	b.u8(param) // varint, < 0x80
	b.u32(0x1234)
	b.u8(scaling)
	b.u16(uint16(len(pts)))
	for _, p := range pts {
		b.f32(p.x)
		b.f32(p.y)
		b.u32(p.interp)
	}
	b.u8(0) // state props
	b.u8(0) // state groups
	return b.Bytes()
}

func stmg(params map[uint32]float32) []byte {
	var b w
	b.f32(-65)
	b.u16(120)
	b.u16(0)
	b.u32(1) // one state group with one transition
	b.u32(7)
	b.u32(0)
	b.u32(1)
	b.u32(1)
	b.u32(2)
	b.u32(3)
	b.u32(1) // one switch group with no items
	b.u32(9)
	b.u32(10)
	b.u8(0)
	b.u32(0)
	b.u32(uint32(len(params)))
	for id, d := range params {
		b.u32(id)
		b.f32(d)
		b.u32(0)
		b.f32(0)
		b.f32(0)
		b.u8(0)
	}
	b.u32(0) // textures
	return b.Bytes()
}

// TestFromBankReadsBusesBindingsAndDefaults: a master bus with the compressor slot and the
// dynamic_range BypassFX1 curve, a child bus with the sfx fader, and the STMG defaults.
func TestFromBankReadsBusesBindingsAndDefaults(t *testing.T) {
	sfx, dr := wwise.NameID("audiooptions_sfx_volume"), wwise.NameID("dynamic_range")
	if sfx != 0x70ebab46 || dr != 0xb122cc8a {
		t.Fatalf("ids %08x %08x", sfx, dr)
	}
	bank := &wwise.Bank{Version: 135, STMG: stmg(map[uint32]float32{sfx: 1, dr: 0}), Objects: map[uint32]wwise.HircObject{
		0x44148a3c: {Type: wwise.HircBus, ID: 0x44148a3c, Body: busBody(0, -2, 0x480f6a5a, dr, 3, 0x1e, 0, []pt{{0, 1, 9}, {1, 0, 9}})},
		0x14ba04a5: {Type: wwise.HircBus, ID: 0x14ba04a5, Body: busBody(0x44148a3c, 2, 0, sfx, 1, 0, 2, []pt{{0, -1, 4}, {1, 0, 4}})},
		0x24bc3475: {Type: wwise.HircAuxBus, ID: 0x24bc3475, Body: busBody(0x14ba04a5, 0, 0x24bc3475, 0x99, 1, 0, 2, nil)},
	}}
	// The same objects by (type, id), plus the reverb aux bus's namesake FX share set (plugin
	// 007f0003), which shares its id: both must be read.
	bank.ByType = map[byte]map[uint32]wwise.HircObject{}
	for id, o := range bank.Objects {
		if bank.ByType[o.Type] == nil {
			bank.ByType[o.Type] = map[uint32]wwise.HircObject{}
		}
		bank.ByType[o.Type][id] = o
	}
	bank.ByType[wwise.HircFxShareSet] = map[uint32]wwise.HircObject{
		0x24bc3475: {Type: wwise.HircFxShareSet, ID: 0x24bc3475, Body: []byte{0x03, 0x00, 0x7f, 0x00, 0, 0, 0, 0}},
	}
	bank.Objects[0x24bc3475] = bank.ByType[wwise.HircFxShareSet][0x24bc3475] // the share set shadows the bus by id
	m, err := FromBank(bank)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Buses) != 3 {
		t.Fatalf("buses %+v", m.Buses)
	}
	master, group, aux := m.Buses[2], m.Buses[0], m.Buses[1]
	if master.ID != "44148a3c" || !master.IsMaster || master.Parent != "" || master.VolumeDB != -2 || len(master.FX) != 1 || master.FX[0] != (FX{1, "480f6a5a", ""}) {
		t.Fatalf("master %+v", master)
	}
	if len(master.RTPCs) != 1 || master.RTPCs[0].Property != "bypass_fx1" || master.RTPCs[0].Param != "dynamic_range" || master.RTPCs[0].Points[1] != [3]float64{1, 0, 9} {
		t.Fatalf("master rtpcs %+v", master.RTPCs)
	}
	if group.ID != "14ba04a5" || group.Parent != "44148a3c" || group.VolumeDB != 2 || len(group.RTPCs) != 1 || group.RTPCs[0].Property != "volume" || group.RTPCs[0].Scaling != 2 {
		t.Fatalf("group %+v", group)
	}
	if aux.ID != "24bc3475" || !aux.Aux || aux.Parent != "14ba04a5" || len(aux.RTPCs) != 0 || len(aux.FX) != 1 || aux.FX[0] != (FX{1, "24bc3475", "007f0003"}) {
		t.Fatalf("aux %+v (an unbound parameter must not be exported)", aux)
	}
	byName := map[string]Param{}
	for _, p := range m.Params {
		byName[p.Name] = p
	}
	if p := byName["audiooptions_sfx_volume"]; !p.HasDefault || p.Default != 1 || p.Setting != "spec_control_sfx_volume" {
		t.Fatalf("sfx param %+v", p)
	}
	if p := byName["dynamic_range"]; !p.HasDefault || p.Default != 0 {
		t.Fatalf("dynamic_range param %+v", p)
	}
	if p := byName["audiooptions_mix_builtinspeakereq"]; p.HasDefault || p.ID != "91657afb" {
		t.Fatalf("speaker eq param %+v", p)
	}
}

// TestReadBusRefusesTrailingBytes: a bus body with bytes after its state chunk is misread.
func TestReadBusRefusesTrailingBytes(t *testing.T) {
	body := append(busBody(1, 0, 0, 2, 1, 0, 2, nil), 0)
	if _, err := wwise.ReadBus(wwise.HircObject{Type: wwise.HircBus, ID: 5, Body: body}, 135); err == nil {
		t.Fatal("trailing byte read without error")
	}
}
