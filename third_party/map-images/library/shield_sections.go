// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, The Library's shield_sections.go unchanged
// (infinite-library c8fdc47, feat/shield-2, 2026-11-22).
package library

// What a render model's tag (`hlmt`) says of its damage sections (docs/SOLVED.md "Shield
// effects"): each section's vitality, stun and recharge numbers, the effects its recharge plays,
// its instant responses (an effect when the section's damage crosses a threshold) and the
// generators that draw a hit on it. A biped's energy shield is the section named "shield"
// (HashName("shield") = d5463c9f on the Spartan's hlmt 09ab2219); its hit, break and recharge
// looks are all here.
//
// LAYOUT (the community Z-15 layout, hlmt.xml's "damage info" struct, cited, not vendored; the
// field order and sizes are Z-15's, the offsets are their sums, and the record size they add up
// to, 304 bytes, is the block's measured stride on the Spartan's model): the root's "damage
// sections" TagBlock at +0x16c holds 304-byte records:
//
//	name StringID +0x00, damage part +0x04 (u8), flags u32 +0x08, runtime flags +0x0c, vitality
//	percentage f32 +0x10, "maximum vitality percentage" (base f32, bounds 2 x f32) +0x14,
//	shield material name StringID +0x20, stun time f32 +0x24, "stun duration" (base, bounds)
//	+0x28, minimum stun damage f32 +0x34, recharge time f32 +0x38, "recharge speed base
//	scalar" (base, bounds) +0x3c, recharge speed curve TagBlock +0x48, recharge fractions TagBlock
//	+0x5c, recharging effect (tag reference) +0x70, pre recharge effect warn time f32 +0x8c, pre
//	recharge effect +0x90 and its marker +0xac, pre recharge abort effect +0xb0 and its marker
//	+0xcc, overcharge time +0xd0, overcharge fraction +0xd4, pre decay time +0xd8, decay time
//	+0xdc, resurrection restored region name +0xe0, anti spam timer duration +0xe4, instant
//	responses TagBlock +0xe8, section damage transfers TagBlock +0xfc, rendering TagBlock +0x110
//	(one record of two references: the 3rd and the 1st person impact generators), runtime
//	recharge velocity f32 +0x124, runtime overcharge velocity +0x128, two runtime i16 +0x12c.
//
// The layout is checked on the bytes beyond its size: the runtime recharge velocity the engine
// stores is 1 / recharge time on every section of the Spartan's model (2 s -> 0.5, 6 s -> 0.1667),
// and the effect references fall on the reference fields.
//
// An instant response is 472 bytes; Z-15 lists 440 of them. The measured record holds, after Z-15's
// "looping effect" reference (+0xa0), one more 28-byte reference (+0xbc, null on every response of
// the Spartan's model) and one more u32 (+0xe0, 0): the fields after them sit 32 bytes later than
// Z-15's sum, and the record's TagBlocks (+0x0c, +0x20, +0x158, +0x16c, +0x1ac) and its trailing
// fields end exactly at 472. Read here: flags +0x00 (u32; bit 24 "can refire"), damage threshold
// f32 +0x34 and min damage threshold +0x38 (fractions of the section's vitality: the response fires
// when the section's vitality drops to the threshold), transition effect (generic) +0x40 and its
// marker +0x5c, transition effect (specific) +0x60 and its marker +0x7c, transition damage effect
// +0x80 and its marker +0x9c, looping effect +0xa0, response delay f32 +0x188 and delay effect
// +0x18c.
//
// The overshield's modifiers: the damage info struct (root +0x144) ends with Z-15's "overshield
// information" struct, its decay rate (0.05 on the Spartan), its stun time scalar (1) and its
// "Generic modifiers" reference to a `gmpm`, at root +0x1f4 (damage info +0xb0). Z-15's sum puts it
// 12 bytes earlier: the measured "properties" struct holds 12 more bytes after "body vitality"
// (+0x74: 0, 5, 90 on the Spartan), and the three resistances (base 1, bounds 0..10) and the two
// overshield numbers then sit 12 bytes later, the reference ending the struct as Z-15 lists it.

import (
	"encoding/binary"
	"fmt"
)

// The overshield's "Generic modifiers" reference (see the header).
const (
	hlmtOffOvershieldModifiers = 0x1f4
	groupModifiers             = "gmpm"
	sectionRefSize             = 0x1c // a tag reference field
)

// ReadOvershieldModifiers reads the `gmpm` the decompressed `hlmt` tag `tag` (GlobalID id) names
// as its overshield's generic modifiers; 0 for none.
func ReadOvershieldModifiers(id uint32, tag []byte) (uint32, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return 0, fmt.Errorf("library: model %08x: %w", id, err)
	}
	r, err := n.root()
	if err != nil {
		return 0, fmt.Errorf("library: model %08x: %w", id, err)
	}
	b := n.bytes(r)
	if len(b) < hlmtOffOvershieldModifiers+sectionRefSize {
		return 0, nil
	}
	ref, group := tagRef(b, hlmtOffOvershieldModifiers)
	if ref == 0 {
		return 0, nil
	}
	if group != groupModifiers {
		return 0, fmt.Errorf("library: model %08x: overshield modifiers name a %q, not a %q", id, group, groupModifiers)
	}
	return ref, nil
}

// modifierWords is every 4-byte word of the data blocks of the decompressed `gmpm` tag `tag`: the
// StringIDs a modifier set names among them. The `gmpm` layout is not read (no community layout
// names its fields); a pbfx property found among its words is the property it sets, INFERRED
// (docs/SOLVED.md "Shield overlay": the Spartan's overshield modifiers a10f090e hold the property
// f4a833ed at +0x160 of the tag, the only pbfx property among their words).
func modifierWords(tag []byte) (map[uint32]bool, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, err
	}
	out := map[uint32]bool{}
	for blk := 0; blk < n.ti.dataBlocks; blk++ {
		b := n.bytes(blk)
		for o := 0; o+4 <= len(b); o += 4 {
			out[binary.LittleEndian.Uint32(b[o:])] = true
		}
	}
	return out, nil
}

// OvershieldProperties returns the StringIDs the overshield modifiers of render model `model` (its
// `hlmt`) hold (modifierWords); nil for a model without them.
func (gm *Game) OvershieldProperties(model uint32) (map[uint32]bool, error) {
	if grp, _, ok := gm.idx.Lookup(model); !ok || grp != groupModel {
		return nil, fmt.Errorf(`library: %08x is not a %q tag of the modules`, model, groupModel)
	}
	tag, err := gm.idx.Extract(model)
	if err != nil {
		return nil, err
	}
	m, err := ReadOvershieldModifiers(model, tag)
	if err != nil || m == 0 {
		return nil, err
	}
	gt, err := gm.idx.Extract(m)
	if err != nil {
		return nil, fmt.Errorf("library: overshield modifiers %08x: %w", m, err)
	}
	return modifierWords(gt)
}

// Layout of a damage section (see the header).
const (
	hlmtOffDamageSections = 0x16c
	damageSectionStride   = 0x130 // 304

	sectionOffName                = 0x00
	sectionOffFlags               = 0x08
	sectionOffVitality            = 0x10
	sectionOffMaxVitality         = 0x14
	sectionOffShieldMaterial      = 0x20
	sectionOffStunTime            = 0x24
	sectionOffStunDuration        = 0x28
	sectionOffMinStunDamage       = 0x34
	sectionOffRechargeTime        = 0x38
	sectionOffRechargeSpeed       = 0x3c
	sectionOffRechargingEffect    = 0x70
	sectionOffPreRechargeWarn     = 0x8c
	sectionOffPreRechargeEffect   = 0x90
	sectionOffPreRechargeMarker   = 0xac
	sectionOffPreAbortEffect      = 0xb0
	sectionOffPreAbortMarker      = 0xcc
	sectionOffInstantResponses    = 0xe8
	sectionOffRendering           = 0x110
	sectionOffRuntimeRechargeVelo = 0x124

	instantResponseStride = 0x1d8 // 472

	responseOffFlags          = 0x00
	responseOffThreshold      = 0x34
	responseOffMinThreshold   = 0x38
	responseOffGeneric        = 0x40
	responseOffGenericMarker  = 0x5c
	responseOffSpecific       = 0x60
	responseOffSpecificMarker = 0x7c
	responseOffDamage         = 0x80
	responseOffDamageMarker   = 0x9c
	responseOffLooping        = 0xa0
	responseOffDelay          = 0x188
	responseOffDelayEffect    = 0x18c
	responseFlagCanRefire     = 1 << 24

	renderingStride = 0x38 // 56: the 3rd and the 1st person impact generators
	renderingOff1st = 0x1c
)

// sectionShield is the name of a model's shield section.
var sectionShield = HashName("shield")

// MalleableValue is a value the engine can scale at run time (a "malleable property" of the
// community layout): its base and its bounds.
type MalleableValue struct {
	Base   float32    `json:"base"`
	Bounds [2]float32 `json:"bounds"`
}

// InstantResponse is one instant response of a damage section: what plays when the section's
// vitality drops to DamageThreshold (a fraction of the section's vitality).
type InstantResponse struct {
	Flags              uint32
	CanRefire          bool
	DamageThreshold    float32
	MinDamageThreshold float32
	// The effects (`effe` GlobalIDs, 0 none) and the markers they play at (StringIDs, 0 the
	// object's origin).
	GenericEffect, GenericMarker   uint32
	SpecificEffect, SpecificMarker uint32
	DamageEffect, DamageMarker     uint32
	LoopingEffect                  uint32
	ResponseDelay                  float32
	DelayEffect                    uint32
}

// ModelDamageSection is one damage section of a render model (see the header).
type ModelDamageSection struct {
	Name           uint32
	Flags          uint32
	Vitality       float32
	MaxVitality    MalleableValue
	ShieldMaterial uint32
	// StunTime and StunDuration are the section's two stun fields (seconds); MinStunDamage the
	// damage below which a hit does not stun. RechargeTime is the time a full recharge takes
	// (the engine's runtime recharge velocity, RechargeVelocity, is its inverse on the measured
	// tags).
	StunTime         float32
	StunDuration     MalleableValue
	MinStunDamage    float32
	RechargeTime     float32
	RechargeSpeed    MalleableValue
	RechargeVelocity float32
	// The recharge's effects (`effe` GlobalIDs, 0 none): RechargingEffect when the recharge
	// starts; PreRechargeEffect PreRechargeWarn seconds before it, PreAbortEffect when that warning
	// is cut short; their markers (0 the origin).
	RechargingEffect                  uint32
	PreRechargeWarn                   float32
	PreRechargeEffect, PreRechargeMkr uint32
	PreAbortEffect, PreAbortMarker    uint32
	Responses                         []InstantResponse
	// Generators are the rendering block's impact generators (`efge`): [0] third person, [1] first
	// person, 0 none.
	Generators [2]uint32
}

// ReadDamageSections reads the damage sections of the decompressed `hlmt` tag `tag` (GlobalID
// id); none for a model without the block.
func ReadDamageSections(id uint32, tag []byte) ([]ModelDamageSection, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: model %08x: %w", id, err)
	}
	r, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: model %08x: %w", id, err)
	}
	b, nb, err := n.records(r, hlmtOffDamageSections, damageSectionStride)
	if err != nil {
		return nil, fmt.Errorf("library: model %08x damage sections: %w", id, err)
	}
	block := n.tagBlock(r, hlmtOffDamageSections)
	out := make([]ModelDamageSection, 0, nb)
	for k := 0; k < nb; k++ {
		s, err := readDamageSection(n, block, b, k)
		if err != nil {
			return nil, fmt.Errorf("library: model %08x damage section %d: %w", id, k, err)
		}
		out = append(out, s)
	}
	return out, nil
}

// readDamageSection reads record k of the damage sections block `block` (its bytes b).
func readDamageSection(n *tagNavigator, block int, b []byte, k int) (ModelDamageSection, error) {
	o := k * damageSectionStride
	malleable := func(at int) MalleableValue {
		return MalleableValue{Base: finite(f32At(b, at)), Bounds: [2]float32{finite(f32At(b, at+4)), finite(f32At(b, at+8))}}
	}
	s := ModelDamageSection{Name: uint32(u32(b, o+sectionOffName)), Flags: uint32(u32(b, o+sectionOffFlags)),
		Vitality: finite(f32At(b, o+sectionOffVitality)), MaxVitality: malleable(o + sectionOffMaxVitality),
		ShieldMaterial: uint32(u32(b, o+sectionOffShieldMaterial)), StunTime: finite(f32At(b, o+sectionOffStunTime)),
		StunDuration: malleable(o + sectionOffStunDuration), MinStunDamage: finite(f32At(b, o+sectionOffMinStunDamage)),
		RechargeTime: finite(f32At(b, o+sectionOffRechargeTime)), RechargeSpeed: malleable(o + sectionOffRechargeSpeed),
		RechargeVelocity: finite(f32At(b, o+sectionOffRuntimeRechargeVelo)),
		PreRechargeWarn:  finite(f32At(b, o+sectionOffPreRechargeWarn)),
		PreRechargeMkr:   uint32(u32(b, o+sectionOffPreRechargeMarker)), PreAbortMarker: uint32(u32(b, o+sectionOffPreAbortMarker))}
	var err error
	if s.RechargingEffect, err = sectionEffect(b, o+sectionOffRechargingEffect, "recharging effect"); err != nil {
		return s, err
	}
	if s.PreRechargeEffect, err = sectionEffect(b, o+sectionOffPreRechargeEffect, "pre recharge effect"); err != nil {
		return s, err
	}
	if s.PreAbortEffect, err = sectionEffect(b, o+sectionOffPreAbortEffect, "pre recharge abort effect"); err != nil {
		return s, err
	}
	resp, nr, err := n.records(block, o+sectionOffInstantResponses, instantResponseStride)
	if err != nil {
		return s, fmt.Errorf("instant responses: %w", err)
	}
	for j := 0; j < nr; j++ {
		ir, err := readInstantResponse(resp, j*instantResponseStride)
		if err != nil {
			return s, fmt.Errorf("instant response %d: %w", j, err)
		}
		s.Responses = append(s.Responses, ir)
	}
	rend, nrend, err := n.records(block, o+sectionOffRendering, renderingStride)
	if err != nil {
		return s, fmt.Errorf("rendering: %w", err)
	}
	if nrend > 0 {
		for slot, at := range []int{0, renderingOff1st} {
			id, g := tagRef(rend, at)
			if id != 0 && g != groupGenerator {
				return s, fmt.Errorf("rendering slot %d: reference of group %q", slot, g)
			}
			s.Generators[slot] = id
		}
	}
	return s, nil
}

// readInstantResponse reads the instant response at byte o of b.
func readInstantResponse(b []byte, o int) (InstantResponse, error) {
	ir := InstantResponse{Flags: uint32(u32(b, o+responseOffFlags)),
		DamageThreshold: finite(f32At(b, o+responseOffThreshold)), MinDamageThreshold: finite(f32At(b, o+responseOffMinThreshold)),
		GenericMarker: uint32(u32(b, o+responseOffGenericMarker)), SpecificMarker: uint32(u32(b, o+responseOffSpecificMarker)),
		DamageMarker: uint32(u32(b, o+responseOffDamageMarker)), ResponseDelay: finite(f32At(b, o+responseOffDelay))}
	ir.CanRefire = ir.Flags&responseFlagCanRefire != 0
	for _, f := range []struct {
		at   int
		dst  *uint32
		name string
	}{{responseOffGeneric, &ir.GenericEffect, "transition effect (generic)"}, {responseOffSpecific, &ir.SpecificEffect, "transition effect (specific)"},
		{responseOffDamage, &ir.DamageEffect, "transition damage effect"}, {responseOffLooping, &ir.LoopingEffect, "looping effect"},
		{responseOffDelayEffect, &ir.DelayEffect, "delay effect"}} {
		id, err := sectionEffect(b, o+f.at, f.name)
		if err != nil {
			return ir, err
		}
		*f.dst = id
	}
	return ir, nil
}

// effectRef is the `effe` reference at byte o of b (0 none); a reference of another group is an
// error (the layout would be wrong).
func sectionEffect(b []byte, o int, name string) (uint32, error) {
	id, g := tagRef(b, o)
	if id != 0 && g != groupEffect {
		return 0, fmt.Errorf("%q of group %q", name, g)
	}
	return id, nil
}

// ShieldDamageSection returns the section named "shield" of sections, nil for none.
func ShieldDamageSection(sections []ModelDamageSection) *ModelDamageSection {
	for i := range sections {
		if sections[i].Name == sectionShield {
			return &sections[i]
		}
	}
	return nil
}

// DamageSections reads the damage sections of the render model `id`.
func (gm *Game) DamageSections(id uint32) ([]ModelDamageSection, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != groupModel {
		return nil, fmt.Errorf(`library: %08x is not a %q tag of the modules`, id, groupModel)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: model %08x: %w", id, err)
	}
	return ReadDamageSections(id, tag)
}
