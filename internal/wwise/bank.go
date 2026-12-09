// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// HIRC object types (Wwise nomenclature) this package interprets.
const (
	HircSound     = 2
	HircAction    = 3
	HircEvent     = 4
	HircRandomSeq = 5
	HircSwitch    = 6
	HircActorMix  = 7
	HircLayer     = 9
)

// HircObject is one raw object of a bank hierarchy: its type, its id and its body (after the id).
type HircObject struct {
	Type byte
	ID   uint32
	Body []byte
}

// Node properties (v135 AkPropID) this package reads from a node's property bundle.
const (
	PropVolume        = 0x00 // dB
	PropAttenuationID = 0x46 // u32: the attenuation (HIRC type 14) the node and its children use
	// PropGameAuxSend is the node's game-defined auxiliary send volume, dB: how much of the voice
	// feeds the reverb of the zone the game routes it to. It adds along the chain like the volume
	// (inferred from the volume's additivity, which the extracted levels confirm).
	PropGameAuxSend = 0x17
	// PropInitialDelay is a node's initial delay (float, seconds): the media starts that long after
	// the event posts it (the same id the infinite-library's sound planner reads, wwise_hirc.go).
	PropInitialDelay = 0x3b
)

// Volume properties of the bus path (wwiser's AkPropID_128 table, ported from the infinite-library's
// wwise_hirc.go, merge 10043e6a; the table's 0x00, 0x3b and 0x46 agree with the ids above).
const (
	PropBusVolume       = 0x05 // dB, a bus's fader (buses only)
	PropMakeUpGain      = 0x06 // dB
	PropOutputBusVolume = 0x18 // dB, the volume sent to the output (parent) bus
)

// HIRC types of the buses (bank version 135: the auxiliary bus is 0x12, wwiser get_hirc_dispatch).
const (
	HircBus    = 8
	HircAuxBus = 0x12
)

// nodeParams reads the direct parent and authored volume of a v135 node.
func nodeParams(o HircObject) (uint32, float64, bool) {
	parent, props, ok := nodeProps(o)
	if !ok {
		return 0, 0, false
	}
	var volume float64
	if v, ok := props[PropVolume]; ok {
		volume = float64(math.Float32frombits(v))
	}
	return parent, volume, true
}

// nodeProps reads the direct parent and the property bundle (id to raw 32-bit value) of a v135
// node.
func nodeProps(o HircObject) (uint32, map[byte]uint32, bool) {
	parent, _, props, ok := nodeBase(o)
	return parent, props, ok
}

// nodeBase reads a v135 node's direct parent, its output bus (OverrideBusId: 0 inherits the
// parent's, any other id is the node's own output bus; wwiser's NodeBaseParams reads it as a plain
// field with no flag gating it) and its property bundle.
func nodeBase(o HircObject) (parent, bus uint32, props map[byte]uint32, ok bool) {
	off := 0
	switch o.Type {
	case HircSound:
		off = 14
	case HircRandomSeq, HircSwitch, HircActorMix, HircLayer:
	default:
		return 0, 0, nil, false
	}
	b := o.Body
	if len(b)-off < 2 {
		return 0, 0, nil, false
	}
	nfx := int(b[off+1])
	off += 2
	if nfx > 0 {
		off += 1 + nfx*7
	}
	if off > len(b) || len(b)-off < 11 {
		return 0, 0, nil, false
	}
	// bOverrideAttachmentParams (u8), OverrideBusId (u32), DirectParentID (u32), priority bits (u8).
	bus = binary.LittleEndian.Uint32(b[off+1:])
	parent = binary.LittleEndian.Uint32(b[off+5:])
	off += 10
	props, ok = readPropBundle(b, off)
	return parent, bus, props, ok
}

// readPropBundle reads a property bundle at off: u8 count, the ids, then one raw u32 per id.
func readPropBundle(b []byte, off int) (map[byte]uint32, bool) {
	if off >= len(b) {
		return nil, false
	}
	n := int(b[off])
	off++
	if n > 64 || len(b)-off < n*5 {
		return nil, false
	}
	props := make(map[byte]uint32, n)
	for i := 0; i < n; i++ {
		props[b[off+i]] = binary.LittleEndian.Uint32(b[off+n+i*4:])
	}
	return props, true
}

// ranSeqLoopFieldsSize is the byte size of a RandomSeq/Sequence container's own fields between
// its Loop field and its children list (CAkRanSeqCntr__SetInitialValues, ported from the
// infinite-library's wwise_hirc.go `readRanSeq`): u16 Loop, LoopMin, LoopMax (6), f32
// TransitionTime (4), f32 TransitionTimeModMin/Max (8), u16 AvoidRepeat (2), u8 TransitionMode,
// RandomMode, Mode, bits (4) = 24 bytes, immediately followed by the children list (u32 count,
// count x u32 id) that `children`/`childrenAt` already locates.
const ranSeqLoopFieldsSize = 24

// childrenAt is `children`, plus the byte offset where the winning {u32 count, ids...} array
// itself starts (not merely its own end): a RandomSeq/Sequence container's randomizer fields
// (LoopCount) sit at a FIXED distance immediately before that offset
// (ranSeqLoopFieldsSize), which this repo's own NodeBaseParams reader (nodeBase) does not reach
// -- NodeBaseParams continues past the property bundles this package already reads with
// positioning, aux routing, advanced settings, a variable-length state chunk and an RTPC list
// (infinite-library wwise_hirc.go's readNodeBase), none of which this package parses. Locating
// the children list by the SAME brute-force shape match `children` already trusts, then counting
// backward a fixed, field-counted distance, finds LoopCount without parsing any of that.
func (bk *Bank) childrenAt(b []byte) (ids []uint32, start int) {
	best := -1
	var bestIDs []uint32
	for off := 0; off+4 <= len(b); off++ {
		n := int(binary.LittleEndian.Uint32(b[off:]))
		if n < 1 || n > 512 || n <= len(bestIDs) || off+4+4*n > len(b) {
			continue
		}
		cand := make([]uint32, 0, n)
		ok := true
		for i := 0; i < n; i++ {
			id := binary.LittleEndian.Uint32(b[off+4+4*i:])
			if _, found := bk.object(id); !found {
				ok = false
				break
			}
			cand = append(cand, id)
		}
		if ok {
			bestIDs = cand
			best = off
		}
	}
	return bestIDs, best
}

// LoopCount reads a RandomSeq/Sequence container's own Loop field
// (CAkRanSeqCntr__SetInitialValues, `ranSeqLoopFieldsSize` bytes before its children list): 0
// means INFINITE -- the container re-triggers its pick forever once a Play action starts it,
// until a Stop action ends the voice, which is what makes a true held loop (the Sentinel Beam's
// fire lsnd, CONFIRMED against the installed game, `libtool sound 3c7399ee -tree`, 2026-12-07:
// "loop forever"). 1 or more plays that many times and ends on its own (the Shock Rifle's and
// MA40's per-shot grain pools, and this install's vehicle destruction explosion, all read "loop
// 1": a single play, not a hint of looping -- CONFIRMED by this same reader against both known
// cases, cross-checked against the real game data, before it was trusted for the Sentinel Beam).
// Only a RandomSeq/Sequence container (HircRandomSeq) carries this field; a Sound, Switch,
// actor-mixer or Layer container does not loop itself, and reports ok=false, as does a container
// whose children list this package's own heuristic cannot locate.
func (bk *Bank) LoopCount(id uint32) (count int, ok bool) {
	o, found := bk.object(id)
	if !found || o.Type != HircRandomSeq {
		return 0, false
	}
	_, start := bk.childrenAt(o.Body)
	if start < ranSeqLoopFieldsSize {
		return 0, false
	}
	return int(binary.LittleEndian.Uint16(o.Body[start-ranSeqLoopFieldsSize:])), true
}

// busBase reads a bus's (or aux bus's) parent bus and its own property bundle (CAkBus
// SetInitialValues, ported from the infinite-library's wwise_hirc.go: OverrideBusId, then a device
// shareset id only on the master bus, whose parent is 0, then BusInitialParams' props, which carry
// no ranged-modifier bundle). The rest of the bus body is not read: the props come first, and the
// fields after them (positioning, ducks, FX, metadata from bank version 140, RTPCs) hold no volume.
func busBase(o HircObject) (parent uint32, props map[byte]uint32, ok bool) {
	if o.Type != HircBus && o.Type != HircAuxBus {
		return 0, nil, false
	}
	b := o.Body
	if len(b) < 4 {
		return 0, nil, false
	}
	parent = binary.LittleEndian.Uint32(b)
	off := 4
	if parent == 0 {
		off += 4 // device shareset
	}
	props, ok = readPropBundle(b, off)
	return parent, props, ok
}

// propDB reads a float property (dB), 0 when absent.
func propDB(props map[byte]uint32, id byte) float64 {
	if v, ok := props[id]; ok {
		return float64(math.Float32frombits(v))
	}
	return 0
}

// BusPath is the dB a hierarchy node accumulates on its way to the master bus (the
// infinite-library's wwise_bus_volume.go, ported): (1) every node of its whole actor-mixer parent
// chain adds its Volume, MakeUpGain and OutputBusVolume, wherever its output bus is chosen; (2) the
// output bus is the nearest non-zero OverrideBusId, the node itself first; (3) each bus up to the
// master adds its Volume, BusVolume, MakeUpGain and OutputBusVolume.
type BusPath struct {
	// NodeDB is the node chain's part (step 1), BusDB the bus chain's (step 3).
	NodeDB, BusDB float64
	// Bus is the output bus (0 when no node of the chain names one), Master the master bus reached
	// (0 when the bus chain did not reach it: a bus missing from every bank looked in).
	Bus, Master uint32
}

// TotalDB is the whole path's dB.
func (p BusPath) TotalDB() float64 { return p.NodeDB + p.BusDB }

// Reached reports whether the path got from the node to the master bus.
func (p BusPath) Reached() bool { return p.Master != 0 }

// BusLookup resolves a bus id this bank does not hold (the buses live in the game's init bank).
type BusLookup func(id uint32) (HircObject, bool)

// SetBusLookup sets where the bus walks look a bus up when neither this bank nor its links has it.
func (bk *Bank) SetBusLookup(l BusLookup) { bk.busLookup = l }

// busObject looks a bus up in this bank, its links, then the bus lookup.
func (bk *Bank) busObject(id uint32) (HircObject, bool) {
	if o, ok := bk.object(id); ok {
		return o, true
	}
	if bk.busLookup != nil {
		return bk.busLookup(id)
	}
	return HircObject{}, false
}

// BusPath walks a hierarchy node (a sound, a container) to the master bus.
func (bk *Bank) BusPath(node uint32) BusPath {
	var p BusPath
	seen := map[uint32]bool{}
	for cur := node; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.object(cur)
		if !ok {
			break
		}
		parent, bus, props, ok := nodeBase(o)
		if !ok {
			break
		}
		p.NodeDB += propDB(props, PropVolume) + propDB(props, PropMakeUpGain) + propDB(props, PropOutputBusVolume)
		if p.Bus == 0 && bus != 0 {
			p.Bus = bus
		}
		cur = parent
	}
	seen = map[uint32]bool{}
	for cur := p.Bus; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.busObject(cur)
		if !ok {
			break
		}
		parent, props, ok := busBase(o)
		if !ok {
			break
		}
		p.BusDB += propDB(props, PropVolume) + propDB(props, PropBusVolume) + propDB(props, PropMakeUpGain) + propDB(props, PropOutputBusVolume)
		if parent == 0 {
			p.Master = cur
			break
		}
		cur = parent
	}
	return p
}

// EventMediaGains returns authored node volume sums in dB for the event's media.
func (bk *Bank) EventMediaGains(eventID uint32) map[uint32]float64 {
	out := map[uint32]float64{}
	for id, m := range bk.EventMediaMix(eventID) {
		out[id] = m.GainDB
	}
	return out
}

// MediaMix is what a media's node chain (the sound, its containers, its actor-mixers) authors
// for its playback.
type MediaMix struct {
	// GainDB is the sum of the chain's node volumes.
	GainDB float64
	// Attenuation is the id of the distance attenuation the media plays with: the one the nearest
	// node of the chain names (a child's overrides its parents'); 0 when none does.
	Attenuation uint32
	// GameAuxSendDB is the sum of the chain's game-defined auxiliary send volumes: the level, against
	// the voice, at which it feeds the zone reverb (the Bandit's first-person shot: -60, its
	// third-person layers: +18).
	GameAuxSendDB float64
	// GameAux is whether the media's chain effectively uses the game-defined aux sends, i.e. reaches
	// the zone reverb at all (Bank.GameAuxOf; GameAuxSendDB means nothing when it is false), and
	// GameAuxDecider the node that decides it.
	GameAux        bool
	GameAuxDecider uint32
	// InitialDelaySec is the sum of the chain's initial delays: how long after the event posts it the
	// media starts.
	InitialDelaySec float64
	// Path is the media's sound node's path to the master bus (BusPath): its TotalDB is the level the
	// game's mix hierarchy sets for it at the master, GainDB included.
	Path BusPath
	// SoundNode is the Sound node that plays the media, where its chain starts (Bank.NormalizeOf).
	SoundNode uint32
	// Normalize is the chain's effective loudness normalization flag (Bank.NormalizeOf from
	// SoundNode): when on, the voice takes its media's `akd ` normalization gain (AKDs.NormalizeDB).
	Normalize bool
}

// Aux byte bits (NodeAuxBits; wwiser's names).
const (
	AuxOverrideGame = 1 << 0 // the node overrides its parent's game-defined aux send setting
	AuxUseGame      = 1 << 1 // the node uses the game-defined aux sends (the zone reverb)
)

// GameAux is a node chain's effective game-defined aux send state.
type GameAux struct {
	// On is whether the chain feeds the game-defined aux sends (the zone reverb's aux buses).
	On bool
	// Decider is the node whose aux byte decides On, and Bits that byte.
	Decider uint32
	Bits    uint8
	// SendDB is the sum of the chain's game aux send volumes (PropGameAuxSend), the level of the
	// send when On.
	SendDB float64
}

// GameAuxOf decides whether a hierarchy node's chain uses the game-defined aux sends, the only
// route into the zone reverb (no bank sets the user aux sends; the Library's
// docs/research/audio-settings-mix.md "Who is sent to the zone reverb", CONFIRMED 2026-12-07 by
// `libtool sound -game-aux` and its census): the nearest node of the chain, the node itself first,
// whose aux byte sets AuxOverrideGame decides with its AuxUseGame bit; when none does, the root of
// the chain (the last node reached) decides. The presence of PropGameAuxSend on a node decides
// nothing. ok is false when the node itself does not read.
func (bk *Bank) GameAuxOf(node uint32) (GameAux, bool) {
	var ga GameAux
	decided, read := false, false
	var last uint32
	var lastBits uint8
	seen := map[uint32]bool{}
	for cur := node; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.object(cur)
		if !ok {
			break
		}
		parent, props, ok := nodeProps(o)
		if !ok {
			break
		}
		bits, ok := NodeAuxBits(o)
		if !ok {
			break
		}
		read = true
		ga.SendDB += propDB(props, PropGameAuxSend)
		if !decided && bits&AuxOverrideGame != 0 {
			decided = true
			ga.On, ga.Decider, ga.Bits = bits&AuxUseGame != 0, cur, bits
		}
		last, lastBits = cur, bits
		cur = parent
	}
	if !read {
		return GameAux{}, false
	}
	if !decided {
		ga.On, ga.Decider, ga.Bits = lastBits&AuxUseGame != 0, last, lastBits
	}
	return ga, true
}

// ReverbDB is the media's zone reverb send for a manifest: the summed game aux send volume when its
// chain uses the game-defined aux sends (GameAux), nil when it is dry (the viewer plays a sound
// without a send dry).
func (m MediaMix) ReverbDB() *float64 {
	if !m.GameAux {
		return nil
	}
	v := m.GameAuxSendDB
	return &v
}

// EventMediaMix returns, for each media the event plays, its node chain's mix.
func (bk *Bank) EventMediaMix(eventID uint32) map[uint32]MediaMix {
	out := map[uint32]MediaMix{}
	ev, ok := bk.Objects[eventID]
	if !ok || ev.Type != HircEvent {
		return out
	}
	seen := map[uint32]bool{}
	var walk func(uint32)
	walk = func(id uint32) {
		if seen[id] {
			return
		}
		seen[id] = true
		o, ok := bk.object(id)
		if !ok {
			return
		}
		if o.Type != HircSound {
			for _, child := range bk.children(o.Body) {
				walk(child)
			}
			return
		}
		if len(o.Body) < 9 {
			return
		}
		media := binary.LittleEndian.Uint32(o.Body[5:])
		if media == 0 {
			return
		}
		if _, exists := out[media]; exists {
			return
		}
		mix := MediaMix{Path: bk.BusPath(o.ID), SoundNode: o.ID}
		if ga, ok := bk.GameAuxOf(o.ID); ok {
			mix.GameAux, mix.GameAuxDecider = ga.On, ga.Decider
		}
		if n, ok := bk.NormalizeOf(o.ID); ok {
			mix.Normalize = n.On
		}
		parents := map[uint32]bool{}
		for {
			if parents[o.ID] {
				break
			}
			parents[o.ID] = true
			parent, props, ok := nodeProps(o)
			if !ok {
				break
			}
			if v, ok := props[PropVolume]; ok {
				mix.GainDB += float64(math.Float32frombits(v))
			}
			if v, ok := props[PropGameAuxSend]; ok {
				mix.GameAuxSendDB += float64(math.Float32frombits(v))
			}
			if v, ok := props[PropInitialDelay]; ok {
				mix.InitialDelaySec += float64(math.Float32frombits(v))
			}
			if a, ok := props[PropAttenuationID]; ok && mix.Attenuation == 0 {
				mix.Attenuation = a
			}
			if parent == 0 {
				break
			}
			o, ok = bk.object(parent)
			if !ok {
				break
			}
		}
		out[media] = mix
	}
	for _, act := range bk.eventActions(ev.Body) {
		if target, ok := bk.playTarget(act); ok {
			walk(target)
		}
	}
	return out
}

// Bank is a parsed sound bank: its header, its embedded media index and its hierarchy.
type Bank struct {
	Version uint32
	ID      uint32
	// Embedded maps an embedded media id to its bytes inside the DATA chunk.
	Embedded map[uint32][]byte
	Objects  map[uint32]HircObject
	Order    []uint32
	// ByType holds every object by (type, id): Wwise ids are unique per object type only (a zone
	// reverb's aux bus, type 0x12, and its FX share set, type 0x10, share one id in the init bank),
	// so Objects, keyed by id alone, keeps the last of such a pair. Objects stays as it is for the
	// node walks that rely on it.
	ByType map[byte]map[uint32]HircObject
	// STMG is the raw global settings chunk (the init bank only; nil elsewhere), read by ParseSTMG.
	STMG []byte
	// linked, when set, holds hierarchy objects of sibling banks, resolved after this bank's
	// own (LinkObjects): an event's Play actions can target containers the runtime loads in a
	// bank of their own.
	linked map[uint32]HircObject
	// busLookup resolves the buses this bank and its links lack (SetBusLookup).
	busLookup BusLookup
}

// object looks an id up in this bank's objects, then in its linked siblings' (the own bank wins).
func (bk *Bank) object(id uint32) (HircObject, bool) {
	if o, ok := bk.Objects[id]; ok {
		return o, true
	}
	if o, ok := bk.linked[id]; ok {
		return o, true
	}
	return HircObject{}, false
}

// LinkObjects makes the hierarchy walks of this bank also resolve the given tables' object ids
// (the tables of sibling banks whose containers an event here plays). Ids this bank itself has
// keep their own object.
func (bk *Bank) LinkObjects(tables ...map[uint32]HircObject) {
	for _, t := range tables {
		for id, o := range t {
			if _, own := bk.Objects[id]; !own {
				if bk.linked == nil {
					bk.linked = map[uint32]HircObject{}
				}
				bk.linked[id] = o
			}
		}
	}
}

// IndexBKHD returns the offset of the bank header in b (a bank may be wrapped in a tag), or -1.
func IndexBKHD(b []byte) int {
	return bytes.Index(b, []byte("BKHD"))
}

// bankChunks splits a bank into its chunks {magic: payload}.
func bankChunks(b []byte) map[string][]byte {
	out := map[string][]byte{}
	for off := 0; off+8 <= len(b); {
		magic := string(b[off : off+4])
		size := int(binary.LittleEndian.Uint32(b[off+4:]))
		start := off + 8
		if size < 0 || start+size > len(b) {
			break
		}
		out[magic] = b[start : start+size]
		off = start + size
	}
	return out
}

// ParseBank parses a bank starting at its BKHD chunk.
func ParseBank(b []byte) (*Bank, error) {
	ch := bankChunks(b)
	head, ok := ch["BKHD"]
	if !ok || len(head) < 8 {
		return nil, errors.New("wwise: bank without BKHD")
	}
	bk := &Bank{
		Version:  binary.LittleEndian.Uint32(head),
		ID:       binary.LittleEndian.Uint32(head[4:]),
		Embedded: map[uint32][]byte{},
		Objects:  map[uint32]HircObject{},
		ByType:   map[byte]map[uint32]HircObject{},
		STMG:     ch["STMG"],
	}
	if didx, ok := ch["DIDX"]; ok {
		data := ch["DATA"]
		for o := 0; o+12 <= len(didx); o += 12 {
			id := binary.LittleEndian.Uint32(didx[o:])
			off := int(binary.LittleEndian.Uint32(didx[o+4:]))
			size := int(binary.LittleEndian.Uint32(didx[o+8:]))
			if off+size <= len(data) {
				bk.Embedded[id] = data[off : off+size]
			}
		}
	}
	if h, ok := ch["HIRC"]; ok {
		if err := bk.readHirc(h); err != nil {
			return nil, err
		}
	}
	return bk, nil
}

// soundActionTypes are the action types, read as the high byte of the action's type word, that
// make a sound heard: a Play (0x04) and the 0x01 variant an event can use to reach its per-take
// containers (measured on the slide_outof movement sound, whose event plays one such container
// per take, each in a bank of its own). The other action types (stop, state, ...) do not.
var soundActionTypes = map[byte]bool{0x04: true, 0x01: true}

// isSoundAction reports whether a parsed action is one of the sound-producing types.
func isSoundAction(b []byte) bool {
	return len(b) >= 6 && soundActionTypes[byte(binary.LittleEndian.Uint16(b)>>8)]
}

// EventMedia returns the media ids an event plays: Event -> its sound actions -> their target ->
// (through containers) -> Sound -> source id. The ids are in hierarchy order, without repeats.
func (bk *Bank) EventMedia(eventID uint32) []uint32 {
	ev, ok := bk.Objects[eventID]
	if !ok || ev.Type != HircEvent {
		return nil
	}
	var out []uint32
	seen := map[uint32]bool{}
	for _, act := range bk.eventActions(ev.Body) {
		if target, ok := bk.playTarget(act); ok {
			bk.collectMedia(target, seen, &out)
		}
	}
	return out
}

// EventLayers returns the media of an event grouped by what sounds together: every group plays
// at once, one media drawn from each. Each sound action's target is walked down: a lone sound is
// a group of one, a layer container plays all its children (each child its own group or groups),
// and a random sequence or switch container plays one of its media (one group). The run foot
// step is three actions, each a random container (three groups); a weapon shot is one layer
// container of three random containers (three groups). Groups keep hierarchy order; empty ones
// are dropped.
func (bk *Bank) EventLayers(eventID uint32) [][]uint32 {
	out, _ := bk.EventLayersTimed(eventID)
	return out
}

// PropDelayTime is an action's delay (int, milliseconds): its target starts that long after the
// event posts (the same id the infinite-library's sound planner reads, wwise_hirc.go).
const PropDelayTime = 0x0f

// actionDelayMs reads a Play action's DelayTime: the action body is u16 type, u32 target, u8 bus
// bit, then the property bundle. 0 when the action has none.
func actionDelayMs(a HircObject) int {
	props, ok := readPropBundle(a.Body, 7)
	if !ok {
		return 0
	}
	if v, ok := props[PropDelayTime]; ok {
		return int(int32(v))
	}
	return 0
}

// EventLayersTimed is EventLayers with each group's start: the DelayTime (ms) of the Play action
// that reaches it (the slide scrape 3cc1fc91 is two Play actions each 250 ms delayed). The group of
// the 0x01 actions starts at 0.
func (bk *Bank) EventLayersTimed(eventID uint32) ([][]uint32, []int) {
	out, delays, _ := bk.EventLayersSpaced(eventID)
	return out, delays
}

// EventLayersSpaced is EventLayersTimed with, parallel to the groups, the acoustic space switch
// each group is (switch.go's SpaceSwitch), nil for every group that is not one. A group that is
// one still lists all its branches' media, as before; the branches say which value plays which.
func (bk *Bank) EventLayersSpaced(eventID uint32) ([][]uint32, []int, []*SpaceSwitch) {
	out, delays, spaces, _ := bk.EventLayerNodes(eventID)
	return out, delays, spaces
}

// EventLayerNodes is EventLayersSpaced with, parallel to the groups, the node each group is (the
// layer container's child, or the Play action's target): the node whose RTPCs, with its
// ancestors', apply to the group. 0 for the group the 0x01 actions draw from (no one node).
func (bk *Bank) EventLayerNodes(eventID uint32) ([][]uint32, []int, []*SpaceSwitch, []uint32) {
	ev, ok := bk.Objects[eventID]
	if !ok || ev.Type != HircEvent {
		return nil, nil, nil, nil
	}
	var out [][]uint32
	var delays []int
	var spaces []*SpaceSwitch
	var roots []uint32
	delay := 0
	// The 0x01 actions do not layer: an event that reaches its takes through them names one
	// container per take (slide_outof), so their media make one group, drawn from like a random
	// container.
	var drawn []uint32
	var walk func(id uint32, depth int)
	walk = func(id uint32, depth int) {
		o, ok := bk.object(id)
		if !ok || depth > 16 {
			return
		}
		if o.Type == HircLayer {
			for _, child := range bk.children(o.Body) {
				walk(child, depth+1)
			}
			return
		}
		var group []uint32
		bk.collectMedia(id, map[uint32]bool{}, &group)
		if len(group) > 0 {
			out = append(out, group)
			delays = append(delays, delay)
			sw, _ := bk.spaceSwitch(o)
			spaces = append(spaces, sw)
			roots = append(roots, id)
		}
	}
	seen := map[uint32]bool{}
	for _, act := range bk.eventActions(ev.Body) {
		target, ok := bk.playTarget(act)
		if !ok {
			continue
		}
		a, _ := bk.object(act)
		if byte(binary.LittleEndian.Uint16(a.Body)>>8) != 0x04 {
			bk.collectMedia(target, seen, &drawn)
			continue
		}
		delay = actionDelayMs(a)
		walk(target, 0)
	}
	if len(drawn) > 0 {
		out = append(out, drawn)
		delays = append(delays, 0)
		spaces = append(spaces, nil)
		roots = append(roots, 0)
	}
	return out, delays, spaces, roots
}

// EventTargetTypes returns the HIRC type of each object an event's sound actions target, in
// action order: a caller tells a random container (each media one take, HircRandomSeq) from a
// layer or switch container whose media are not interchangeable.
func (bk *Bank) EventTargetTypes(eventID uint32) []byte {
	ev, ok := bk.Objects[eventID]
	if !ok || ev.Type != HircEvent {
		return nil
	}
	var out []byte
	for _, act := range bk.eventActions(ev.Body) {
		if target, ok := bk.playTarget(act); ok {
			if o, ok := bk.object(target); ok {
				out = append(out, o.Type)
			}
		}
	}
	return out
}

// eventActions reads an event's action list (v135: u8 count, then ids; older banks: u32 count),
// keeping the reading whose every id is an Action of this bank.
func (bk *Bank) eventActions(b []byte) []uint32 {
	for _, form := range [][2]int{{1, 0}, {4, 0}} {
		start := form[0]
		if len(b) < start {
			continue
		}
		n := int(b[0])
		if start == 4 {
			n = int(binary.LittleEndian.Uint32(b))
		}
		if n <= 0 || start+4*n > len(b) {
			continue
		}
		ids := make([]uint32, 0, n)
		for i := 0; i < n; i++ {
			id := binary.LittleEndian.Uint32(b[start+4*i:])
			if o, ok := bk.object(id); !ok || o.Type != HircAction {
				ids = nil
				break
			}
			ids = append(ids, id)
		}
		if ids != nil {
			return ids
		}
	}
	return nil
}

// playTarget returns the object a sound action targets (u16 action type, then u32 target id).
func (bk *Bank) playTarget(actionID uint32) (uint32, bool) {
	act, ok := bk.object(actionID)
	if !ok {
		return 0, false
	}
	if !isSoundAction(act.Body) {
		return 0, false
	}
	id := binary.LittleEndian.Uint32(act.Body[2:])
	_, ok = bk.object(id)
	return id, ok
}

// PlayTargets returns the ids the event's sound actions name, in action order, whether or not
// the target object lives in this bank (an action names a container in a sibling bank the
// runtime loads alongside; the action itself is read here).
func (bk *Bank) PlayTargets(eventID uint32) []uint32 {
	ev, ok := bk.Objects[eventID]
	if !ok || ev.Type != HircEvent {
		return nil
	}
	var out []uint32
	for _, act := range bk.eventActions(ev.Body) {
		a, ok := bk.object(act)
		if !ok || !isSoundAction(a.Body) {
			continue
		}
		out = append(out, binary.LittleEndian.Uint32(a.Body[2:]))
	}
	return out
}

// collectMedia walks down from an object to its sounds. A Sound's source id sits after its
// plugin id (u32) and stream type (u8). A container's children are found as the longest
// {u32 count, ids...} list whose every id is an object of this bank.
func (bk *Bank) collectMedia(id uint32, seen map[uint32]bool, out *[]uint32) {
	if seen[id] {
		return
	}
	seen[id] = true
	o, ok := bk.object(id)
	if !ok {
		return
	}
	if o.Type == HircSound {
		if len(o.Body) >= 9 {
			if src := binary.LittleEndian.Uint32(o.Body[5:]); src != 0 {
				*out = appendUnique(*out, src)
			}
		}
		return
	}
	for _, child := range bk.children(o.Body) {
		bk.collectMedia(child, seen, out)
	}
}

func appendUnique(list []uint32, v uint32) []uint32 {
	for _, x := range list {
		if x == v {
			return list
		}
	}
	return append(list, v)
}

// Children returns a hierarchy object's direct children (a container's own, not recursive), the
// same list collectMedia and EventLayersTimed walk down. Exported for callers that need the node
// tree's actual shape (which child is which) rather than its flattened media (shots.go's
// grain/tail split of an automatic weapon's looping fire sound).
func (bk *Bank) Children(id uint32) []uint32 {
	o, ok := bk.object(id)
	if !ok {
		return nil
	}
	return bk.children(o.Body)
}

// Object returns a hierarchy object by id, for callers that need its type or raw body (Children
// walks containers; a caller that also needs a node's own type, e.g. to tell a switch container
// from a sequence one, reads it here).
func (bk *Bank) Object(id uint32) (HircObject, bool) {
	return bk.object(id)
}

// NodeMedia returns every media id reachable under a hierarchy node (a Sound, or a container's
// whole subtree), in hierarchy order without repeats: the same walk collectMedia does for an
// event's target, exported so a caller can read one branch of a node tree on its own (shots.go's
// grain/tail split of an automatic weapon's looping fire sound reads each of a layer's two
// RandomSeq children separately, rather than flattening the whole layer the way EventMedia does).
func (bk *Bank) NodeMedia(id uint32) []uint32 {
	var out []uint32
	bk.collectMedia(id, map[uint32]bool{}, &out)
	return out
}

// children finds a container's child list without knowing the version's exact layout.
func (bk *Bank) children(b []byte) []uint32 {
	ids, _ := bk.childrenAt(b)
	return ids
}

// readHirc reads {count, then count x (type u8, size u32, id u32, body)}.
func (bk *Bank) readHirc(h []byte) error {
	if len(h) < 4 {
		return errors.New("wwise: short HIRC")
	}
	n := int(binary.LittleEndian.Uint32(h))
	off := 4
	for i := 0; i < n; i++ {
		if off+9 > len(h) {
			return fmt.Errorf("wwise: HIRC object %d out of bounds", i)
		}
		typ := h[off]
		size := int(binary.LittleEndian.Uint32(h[off+1:]))
		end := off + 5 + size
		if size < 4 || end > len(h) {
			return fmt.Errorf("wwise: HIRC object %d has a bad size", i)
		}
		id := binary.LittleEndian.Uint32(h[off+5:])
		o := HircObject{Type: typ, ID: id, Body: h[off+9 : end]}
		bk.Objects[id] = o
		if bk.ByType[typ] == nil {
			bk.ByType[typ] = map[uint32]HircObject{}
		}
		bk.ByType[typ][id] = o
		bk.Order = append(bk.Order, id)
		off = end
	}
	return nil
}
