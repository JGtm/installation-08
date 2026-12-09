// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's weapon_effects.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// What a weapon tag says of its effects: the effects it attaches to markers of its model (running
// while it is held: the Shock Rifle's electricity around its barrel housing), the object functions
// that scale and gate them, and the effect its first barrel plays when it fires.
//
// LAYOUT (this build; the `item/object` part of the weapon root is the community `weap` layout's,
// the 64 bytes this build adds all lie after it: weapon.go and
// census_weapon_animations_gamefiles_test.go. Installation 08 reads the same fields by the spacing
// of the root's block fields, internal/weaponicons/weaplayout.go, attachments.go and shot.go, see
// NOTICE.md):
//
//	root +0x1d4  functions (88-byte records): flags u32 +0x00 (bit 0 invert), import name StringID
//	             +0x04, no-import default f32 +0x08, export name StringID +0x0c, turn off with
//	             StringID +0x10, default function (a data field, its mapping function's bytes) +0x20
//	root +0x248  attachments (208-byte records): type tag reference +0x04 (an `effe`, or an `lsnd`
//	             left out), marker StringID +0xc0, primary scale +0xc8 and secondary scale +0xcc
//	             (StringIDs of function export names; 0 none)
//	root +0xcd4  barrels (928-byte records): rounds per second 2 x f32 +0x04, shots per fire 2 x i16
//	             +0x38, firing effects block +0x300 (784-byte records: firing effect overrides/effect
//	             +0x04, firing effect +0x16c, both `effe` references)
//
// An attachment whose primary scale names no function is not an idle effect: the flag's team
// banner is an attachment of that kind, drawn by its own rules (Installation 08's reading).

import "fmt"

// Layout of a weapon's effect fields (see the header).
const (
	weapOffFunctions       = 0x1d4
	weapFunctionSize       = 88
	weapFnOffFlags         = 0x00
	weapFnOffImport        = 0x04
	weapFnOffDefault       = 0x08
	weapFnOffExport        = 0x0c
	weapFnOffTurnOff       = 0x10
	weapFnOffMapping       = 0x20
	weapFnFlagInvert       = 1
	weapOffAttachments     = 0x248
	weapAttachmentSize     = 208
	weapAttachOffType      = 0x04
	weapAttachOffVariants  = 0xac // LOCAL-CHANGE: variant names, Library 6eba6a2
	weapAttachVariantSize  = 4
	weapAttachOffMarker    = 0xc0
	weapAttachOffFlags     = 0xc5 // LOCAL-CHANGE: attachment flags u8, infinite-library 64413a9b
	weapAttachOffPrimary   = 0xc8
	weapAttachOffSecondary = 0xcc
	weapOffBarrels         = 0xcd4
	weapBarrelSize         = 928
	weapBarrelOffRate      = 0x04
	weapBarrelOffShots     = 0x38
	weapBarrelOffEffects   = 0x300
	weapFiringEffectSize   = 784
	weapFiringOffOverride  = 0x04
	weapFiringOffEffect    = 0x16c
)

// EffectAttachment is an effect a weapon attaches at a marker of its model, scaled by two of its
// functions (StringIDs of their export names; 0 for none).
type EffectAttachment struct {
	Effect, Marker            uint32
	PrimaryScale, SecondScale uint32
	Variants                  []uint32 // LOCAL-CHANGE: empty means every variant.
	// LOCAL-CHANGE: Flags is the record's flags byte (+0xc5; AttachmentAlwaysCreate,
	// AttachmentScaleFromObject), read by PlacedObjectEffects only.
	Flags uint8
}

// LOCAL-CHANGE: attachment flags (+0xc5) bits, CONFIRMED in the exe (infinite-library
// forge-objects.md "Non-looping attachments", 64413a9b): bit 0 "always create" makes the gate
// 0x1405fbbc4 answer on whatever the primary scale's function says; bit 1 multiplies the created
// effect's scale by the object's scale (0x1405fb9ee).
const (
	AttachmentAlwaysCreate    uint8 = 1 << 0
	AttachmentScaleFromObject uint8 = 1 << 1
)

// ObjectFunction is one of a weapon's object functions. Its value is its import's (Default when the
// object has no such import) through its mapping, inverted when Invert, and 0 while the function
// named TurnOffWith is 0 (the community layout's field comments; effects.js evaluates it).
type ObjectFunction struct {
	Import, Export, TurnOffWith uint32
	Default                     float32
	Invert                      bool
	// Mapping is the function's `default function`; nil when the tag holds none or it is the
	// identity from 0 to 1. MappingError says why a mapping was not decoded (it then reads as the
	// identity, as the engine's default).
	Mapping      *MappingFunction
	MappingError string
}

// BarrelFiring is what a weapon's first barrel plays when it fires: its firing effect (0 for none),
// the rounds a second and shots a trigger pull fires (bounds).
type BarrelFiring struct {
	Effect          uint32
	RoundsPerSecond [2]float32
	ShotsPerFire    [2]int
}

// WeaponEffects is what a weapon tag says of its effects.
type WeaponEffects struct {
	ID          uint32
	Attachments []EffectAttachment
	Functions   []ObjectFunction
	// Firing is the first barrel's; nil for a weapon without a barrel.
	Firing *BarrelFiring
	// LOCAL-CHANGE: Parts are the attachments that name a `lens` or a `gldf` tag directly instead
	// of an effect, in tag order.
	Parts []PartAttachment
}

// LOCAL-CHANGE: PartAttachment is an object attachment naming a lens flare (`lens`) or a cheap
// light (`gldf`) directly: its group, tag, marker and scale functions (as EffectAttachment's).
type PartAttachment struct {
	Group                     string
	Tag, Marker               uint32
	PrimaryScale, SecondScale uint32
}

// groupLensFlare is the lens flare tag group (LOCAL-CHANGE).
const groupLensFlare = "lens"

// IdleAttachments returns the attachments that are idle effects: scaled by a function.
func (w *WeaponEffects) IdleAttachments() []EffectAttachment {
	var out []EffectAttachment
	for _, a := range w.Attachments {
		if a.PrimaryScale != 0 {
			out = append(out, a)
		}
	}
	return out
}

// objectAttachments reads the attachments block (root +0x248) of the object tag whose root record
// is r into w. The block is on the shared `object` base every object tag starts with, so any group
// reads it; withVariants reads each attachment's nested variant names block (a weapon's; a gadget
// object carries none).
func (w *WeaponEffects) objectAttachments(n *tagNavigator, r int, id uint32, withVariants bool) error {
	att, na, err := n.records(r, weapOffAttachments, weapAttachmentSize)
	if err != nil {
		return fmt.Errorf("library: object %08x attachments: %w", id, err)
	}
	ab := n.tagBlock(r, weapOffAttachments)
	for k := 0; k < na; k++ {
		o := k * weapAttachmentSize
		fx, g := tagRef(att, o+weapAttachOffType)
		// LOCAL-CHANGE: an attachment naming a lens flare or a cheap light directly (the Active Camo
		// pickup eqip e7be9f5c's lens ad46ef83 and gldf edd08e1f) is kept in Parts.
		if fx != 0 && (g == groupLensFlare || g == GroupCheapLight) {
			w.Parts = append(w.Parts, PartAttachment{Group: g, Tag: fx, Marker: uint32(u32(att, o+weapAttachOffMarker)),
				PrimaryScale: uint32(u32(att, o+weapAttachOffPrimary)), SecondScale: uint32(u32(att, o+weapAttachOffSecondary))})
			continue
		}
		if fx == 0 || g != groupEffect {
			continue
		}
		a := EffectAttachment{Effect: fx, Marker: uint32(u32(att, o+weapAttachOffMarker)),
			PrimaryScale: uint32(u32(att, o+weapAttachOffPrimary)), SecondScale: uint32(u32(att, o+weapAttachOffSecondary))}
		// LOCAL-CHANGE: read the nested variant names block (Library 6eba6a2).
		if withVariants {
			vn, nv, err := n.records(ab, o+weapAttachOffVariants, weapAttachVariantSize)
			if err != nil {
				return fmt.Errorf("library: object %08x attachment %d variant names: %w", id, k, err)
			}
			for v := 0; v < nv; v++ {
				a.Variants = append(a.Variants, uint32(u32(vn, v*weapAttachVariantSize)))
			}
		}
		w.Attachments = append(w.Attachments, a)
	}
	return nil
}

// objectFunctions reads the functions block (root +0x1d4) of the object tag whose root record is r
// into w, from the shared `object` base (see objectAttachments).
func (w *WeaponEffects) objectFunctions(n *tagNavigator, r int, id uint32) error {
	fns, nf, err := n.records(r, weapOffFunctions, weapFunctionSize)
	if err != nil {
		return fmt.Errorf("library: object %08x functions: %w", id, err)
	}
	data := n.dataFields(n.tagBlock(r, weapOffFunctions))
	for k := 0; k < nf; k++ {
		o := k * weapFunctionSize
		f := ObjectFunction{Import: uint32(u32(fns, o+weapFnOffImport)), Default: finite(f32At(fns, o+weapFnOffDefault)),
			Export: uint32(u32(fns, o+weapFnOffExport)), TurnOffWith: uint32(u32(fns, o+weapFnOffTurnOff)),
			Invert: u32(fns, o+weapFnOffFlags)&weapFnFlagInvert != 0}
		if b, ok := data[o+weapFnOffMapping]; ok && len(b) > 0 {
			m, err := DecodeMappingFunction(nil, b)
			switch {
			case err != nil:
				f.MappingError = err.Error()
			case !(m.Type == FunctionIdentity && !m.Ranged && m.Min == 0 && m.Max == 1):
				f.Mapping = &m
			}
		}
		w.Functions = append(w.Functions, f)
	}
	return nil
}

// ReadWeaponEffects reads the effect fields of the decompressed `weap` tag `tag` (GlobalID id).
func ReadWeaponEffects(id uint32, tag []byte) (*WeaponEffects, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: weapon %08x: %w", id, err)
	}
	r, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: weapon %08x: %w", id, err)
	}
	if size := len(n.bytes(r)); size != weapRootSize {
		return nil, fmt.Errorf("library: weapon %08x: root of %d bytes, %d measured", id, size, weapRootSize)
	}
	w := &WeaponEffects{ID: id}
	if err := w.objectAttachments(n, r, id, true); err != nil {
		return nil, err
	}
	if err := w.objectFunctions(n, r, id); err != nil {
		return nil, err
	}
	barrels, nb, err := n.records(r, weapOffBarrels, weapBarrelSize)
	if err != nil {
		return nil, fmt.Errorf("library: weapon %08x barrels: %w", id, err)
	}
	if nb > 0 {
		f := &BarrelFiring{RoundsPerSecond: [2]float32{finite(f32At(barrels, weapBarrelOffRate)), finite(f32At(barrels, weapBarrelOffRate+4))},
			ShotsPerFire: [2]int{int(int16(u16(barrels, weapBarrelOffShots))), int(int16(u16(barrels, weapBarrelOffShots+2)))}}
		fe, nfe, err := n.records(n.tagBlock(r, weapOffBarrels), weapBarrelOffEffects, weapFiringEffectSize)
		if err != nil {
			return nil, fmt.Errorf("library: weapon %08x firing effects: %w", id, err)
		}
		// The override names the effect on the Shock Rifle, whose plain firing effect is null; which
		// one the engine plays when both are set is not read (none of the 192 weapons is checked).
		for e := 0; e < nfe && f.Effect == 0; e++ {
			for _, off := range []int{weapFiringOffOverride, weapFiringOffEffect} {
				if x, g := tagRef(fe, e*weapFiringEffectSize+off); x != 0 && g == groupEffect && f.Effect == 0 {
					f.Effect = x
				}
			}
		}
		w.Firing = f
	}
	return w, nil
}

// ReadObjectEffects reads the effect fields of the decompressed tag `tag` (GlobalID id) of ANY
// object group (a weapon, a `bloc`, a `scen`, an `eqip`): its attachments and functions, from the
// shared `object` base. It enforces no root size (a group's own fields follow the base, of any
// length) and reads no barrels: Firing is nil. A root too short to hold the attachments block is an
// error.
func ReadObjectEffects(id uint32, tag []byte) (*WeaponEffects, error) {
	return readObjectEffects(id, tag, false)
}

// ReadObjectEffectsWithVariants is ReadObjectEffects that also reads each attachment's variant names
// (LOCAL-CHANGE, Library equipment-use-chain.md §3: the shared obje attachment record's +0xac block
// is on every object group; bloc d2939254 gates its two glows by it, 734ac9f4 camo, 8f36d97b
// over_charge).
func ReadObjectEffectsWithVariants(id uint32, tag []byte) (*WeaponEffects, error) {
	return readObjectEffects(id, tag, true)
}

func readObjectEffects(id uint32, tag []byte, withVariants bool) (*WeaponEffects, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: object %08x: %w", id, err)
	}
	r, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: object %08x: %w", id, err)
	}
	if size := len(n.bytes(r)); size < weapOffAttachments+weapAttachmentSize {
		return nil, fmt.Errorf("library: object %08x: root of %d bytes, too short for the shared object base", id, size)
	}
	w := &WeaponEffects{ID: id}
	if err := w.objectAttachments(n, r, id, withVariants); err != nil {
		return nil, err
	}
	if err := w.objectFunctions(n, r, id); err != nil {
		return nil, err
	}
	return w, nil
}

// WeaponEffects reads the effect fields of the weapon tag `id`.
func (gm *Game) WeaponEffects(id uint32) (*WeaponEffects, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupWeapon {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, GroupWeapon)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: weapon %08x: %w", id, err)
	}
	return ReadWeaponEffects(id, tag)
}
