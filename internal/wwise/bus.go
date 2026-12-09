// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"fmt"
	"sort"
)

// Bus is a bus (or auxiliary bus) read whole: its parent bus (0 on a master bus), its own
// property bundle, its effect slots and its RTPC list. The player's audio settings
// (audiooptions_*_volume, dynamic_range) bind as RTPCs on the init bank's buses (the Library's
// docs/research/audio-settings-mix.md, 2026-12-07).
type Bus struct {
	ID, Parent uint32
	Type       byte
	Props      map[byte]uint32
	FX         []BusFX
	RTPCs      []RTPC
	// stateGroups is the bus's state chunk (BusStates resolves it into offsets).
	stateGroups []stateGroup
}

// BusFX is one effect slot of a bus: its slot index and the effect (or share set) id.
type BusFX struct {
	Index uint8
	FX    uint32
}

// VolumeDB is the bus's own dB on the way to its parent: Volume + BusVolume + MakeUpGain +
// OutputBusVolume, the same sum BusPath adds per bus.
func (b Bus) VolumeDB() float64 {
	return propDB(b.Props, PropVolume) + propDB(b.Props, PropBusVolume) + propDB(b.Props, PropMakeUpGain) + propDB(b.Props, PropOutputBusVolume)
}

// BusChainDB walks a bus (for example a zone reverb's aux bus) up to the master bus and returns the
// dB the buses add on the way, the bus itself and the master included: the same per-bus sum as
// BusPath's bus chain (Volume, BusVolume, MakeUpGain, OutputBusVolume). ok is false when the walk
// does not reach the master (a bus missing from every bank looked in).
func (bk *Bank) BusChainDB(bus uint32) (db float64, ok bool) {
	seen := map[uint32]bool{}
	for cur := bus; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, found := bk.busObject(cur)
		if !found {
			return db, false
		}
		parent, props, read := busBase(o)
		if !read {
			return db, false
		}
		db += propDB(props, PropVolume) + propDB(props, PropBusVolume) + propDB(props, PropMakeUpGain) + propDB(props, PropOutputBusVolume)
		if parent == 0 {
			return db, true
		}
		cur = parent
	}
	return db, false
}

// ReadBus reads a bus object whole (CAkBus__SetInitialValues), ported from the infinite-library's
// mapextractor/internal/himap/wwise_hirc.go bus case (fixed 2026-12-07: the aux byte's bit 2 brings
// no id, the state chunk's property list has no value, the FX chunk sits before the RTPCs):
//
//	u32 parent; u32 device shareset (master bus only); props (u8 n, n ids, n u32, no ranged
//	bundle); positioning; u8 aux bits (bit 3: four u32 user aux buses); u32 reflections aux bus;
//	u8 flags; u16 max instances; u32 channel config; u8 HDR flags; s32 recovery time; f32 max duck
//	volume; u32 duck count x 18 bytes; u8 fx count (when > 0: u8 bypass bits, n x (u8 index, u32
//	id, u8 share set, u8 rendered)); u32 mixer plugin; u8 its share set; u8 override attachment;
//	(bank version 140 and up: u8 n x (u8 index, u32 id, u8 share set)); RTPCs; state chunk.
//
// The body must read exactly to its end.
func ReadBus(o HircObject, version uint32) (Bus, error) {
	if o.Type != HircBus && o.Type != HircAuxBus {
		return Bus{}, fmt.Errorf("object %08x (type %d) is not a bus", o.ID, o.Type)
	}
	b := Bus{ID: o.ID, Type: o.Type, Props: map[byte]uint32{}}
	c := &cursor{b: o.Body}
	b.Parent = c.u32()
	if b.Parent == 0 {
		c.u32() // device shareset
	}
	n := int(c.u8())
	ids := c.take(n)
	for i := 0; i < n && c.err == nil; i++ {
		b.Props[ids[i]] = c.u32()
	}
	c.positioning()
	if aux := c.u8(); aux&(1<<3) != 0 {
		c.skip(16)
	}
	c.u32()   // reflections aux bus
	c.u8()    // flags
	c.u16()   // max instances
	c.u32()   // channel config
	c.u8()    // HDR flags
	c.skip(8) // recovery time, max duck volume
	c.skip(18 * c.count(18))
	if m := int(c.u8()); m > 0 {
		c.u8() // bypass bits
		for i := 0; i < m && c.err == nil; i++ {
			b.FX = append(b.FX, BusFX{Index: c.u8(), FX: c.u32()})
			c.skip(2)
		}
	}
	c.u32() // mixer plugin
	c.u8()  // its share set
	c.u8()  // override attachment params
	if version >= 140 {
		for m := int(c.u8()); m > 0 && c.err == nil; m-- {
			b.FX = append(b.FX, BusFX{Index: c.u8(), FX: c.u32()})
			c.u8()
		}
	}
	b.RTPCs = c.rtpcs()
	b.stateGroups = c.readStateChunk()
	if c.err == nil && c.p != len(c.b) {
		c.err = fmt.Errorf("%d bytes left after the state chunk (+%#x)", len(c.b)-c.p, c.p)
	}
	if c.err != nil {
		return Bus{}, fmt.Errorf("bus %08x: %w", o.ID, c.err)
	}
	return b, nil
}

// HircFxShareSet and HircFxCustom are the effect objects (bank version 135).
const (
	HircFxShareSet = 0x10
	HircFxCustom   = 0x11
)

// FXPlugin returns the plugin id of effect id (an FX share set, else a custom effect: the first
// u32 of its body); false when the bank holds neither.
func (bk *Bank) FXPlugin(id uint32) (uint32, bool) {
	for _, t := range []byte{HircFxShareSet, HircFxCustom} {
		if o, ok := bk.ByType[t][id]; ok && len(o.Body) >= 4 {
			return uint32(o.Body[0]) | uint32(o.Body[1])<<8 | uint32(o.Body[2])<<16 | uint32(o.Body[3])<<24, true
		}
	}
	return 0, false
}

// Buses reads every bus and auxiliary bus of the bank by (type, id), sorted by id.
func (bk *Bank) Buses() ([]Bus, error) {
	var out []Bus
	for _, t := range []byte{HircBus, HircAuxBus} {
		for _, o := range bk.ByType[t] {
			b, err := ReadBus(o, bk.Version)
			if err != nil {
				return nil, err
			}
			out = append(out, b)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}
