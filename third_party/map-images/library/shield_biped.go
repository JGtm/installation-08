// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, the biped half of infinite-library c8fdc47
// shield_effects.go (from its biped header to its end; 2026-11-22), unchanged; the model's older
// "new damage info" reader is left out.
package library

import "fmt"

// What a biped's tag (`bipd`) says of its energy shield and its body (docs/SOLVED.md "Shield
// effects"): the full-body effects of the `pbfx` tag its root names at +0x514, the effect its root
// names at +0x1624, and the attachment that loops while its shield is depleted. The hit, break and
// recharge looks are the model's (its "shield" damage section, shield_sections.go).
//
// LAYOUT (this build; measured on the Spartan bipd ce809021 / pbfx b2024569):
//
//	bipd root +0x514  `pbfx` reference: the "Property Based Effects" of the community layout (Z-15
//	                  bipd.xml, cited)
//	bipd root +0x1624 `effe` reference: the "Rez Out Effect" (Z-15 bipd.xml): the root's last fields
//	                  are that reference, the f32 "Rez Out Effect Buffer" (+0x1640, 0.5 on the
//	                  Spartan) and the "Hover Properties" block, ending exactly at the Spartan
//	                  root's 5720 bytes
//	bipd root +0x1d4  object functions and +0x248 attachments: the shared `obje` base
//	                  (vehicle_effects.go reads it)
//
// The `pbfx` root holds the "Full Body Effects" TagBlock at +0x10 (Z-15 pbfx.xml: "pairs boolean
// malleable properties with full body effect tags", and a priority to each pair): 36-byte records,
// the property's StringID +0x00, the priority f32 +0x04, the effect reference +0x08. The Spartan's
// two properties (f4a833ed, 9ec79ea2) do not resolve to a name; what sets each is found by which
// `gmpm` modifier tags hold it: f4a833ed the model's overshield modifiers (shield_sections.go,
// ReadOvershieldModifiers), 9ec79ea2 the active camouflage equipment's.
//
// The depleted loop: the object function whose import is the engine's "shield_depleted" exports a
// name an attachment's primary scale names; that attachment's effect runs, at its marker, while the
// function is not 0 (the attachment rule of weapon_effects.go). On the Spartan: function 0 imports
// shield_depleted, exports e72e7890, turns off with body_vitality; attachment 1 runs `effe 5f5e948b`
// at fx_root, primary scale e72e7890, secondary scale fx_camo.

const (
	groupBipedEffects = "pbfx"

	bipdOffEffects  = 0x514  // the `pbfx` reference
	bipdOffRezOut   = 0x1624 // the "Rez Out Effect" reference
	bipdRootMinSize = 0x1640 // the last reference's field plus its 28 bytes

	pbfxOffEffects    = 0x10 // the root's "Full Body Effects" TagBlock
	pbfxRecordStride  = 0x24 // 36-byte records
	pbfxOffProperty   = 0x00
	pbfxOffPriority   = 0x04
	pbfxOffEffectRefr = 0x08
)

// importShieldDepleted is the engine's object function input that is not 0 while the shield is
// depleted.
var importShieldDepleted = HashName("shield_depleted")

// PropertyEffect is one full-body effect of a biped's `pbfx`: Effect plays while the boolean
// malleable property Property is on, the one of highest Priority when several are.
type PropertyEffect struct {
	Property uint32
	Priority float32
	Effect   uint32
}

// BipedShieldEffects is what a biped's tag says of its shield and body looks; 0 or empty for a
// look the biped does not carry.
type BipedShieldEffects struct {
	ID uint32
	// Properties are the `pbfx`'s full-body effects, in record order.
	Properties []PropertyEffect
	// RezOut is the root's "Rez Out Effect": a gold sweep, rising sparks and a fade of the body.
	RezOut uint32
	// Depleted is the attachment that runs while the shield is depleted (Effect 0 for none), and
	// DepletedFunction the export name of the function that gates it.
	Depleted         EffectAttachment
	DepletedFunction uint32
}

// ReadBipedShieldEffects reads the decompressed `bipd` tag `bipd` (GlobalID id) and, when its root
// names a `pbfx` tag, the decompressed `pbfx` tag `pbfx`.
func ReadBipedShieldEffects(id uint32, bipd, pbfx []byte) (*BipedShieldEffects, error) {
	n, err := newTagNavigator(bipd)
	if err != nil {
		return nil, fmt.Errorf("library: biped %08x: %w", id, err)
	}
	r, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: biped %08x: %w", id, err)
	}
	root := n.bytes(r)
	if len(root) < bipdRootMinSize {
		return nil, fmt.Errorf("library: biped %08x: root of %d bytes, at least %d expected", id, len(root), bipdRootMinSize)
	}
	out := &BipedShieldEffects{ID: id}
	pid, g := tagRef(root, bipdOffEffects)
	if pid != 0 && g != groupBipedEffects {
		return nil, fmt.Errorf("library: biped %08x: reference at +0x514 of group %q", id, g)
	}
	out.RezOut, g = tagRef(root, bipdOffRezOut)
	if out.RezOut != 0 && g != groupEffect {
		return nil, fmt.Errorf("library: biped %08x: reference at +0x1624 of group %q", id, g)
	}
	obj, err := ReadVehicleEffects(id, bipd) // the shared obje base's functions and attachments
	if err != nil {
		return nil, fmt.Errorf("library: biped %08x obje base: %w", id, err)
	}
	out.Depleted, out.DepletedFunction = depletedAttachment(obj)
	if pid == 0 {
		return out, nil
	}
	if pbfx == nil {
		return nil, fmt.Errorf("library: biped %08x: names %08x of its effects, not given", id, pid)
	}
	if out.Properties, err = readPropertyEffects(pbfx); err != nil {
		return nil, fmt.Errorf("library: biped %08x pbfx %08x: %w", id, pid, err)
	}
	return out, nil
}

// depletedAttachment is the attachment of obj whose primary scale is the export of the function
// that imports shield_depleted, and that export; zero values when there is none.
func depletedAttachment(obj *VehicleEffects) (EffectAttachment, uint32) {
	for _, f := range obj.Functions {
		if f.Import != importShieldDepleted || f.Export == 0 {
			continue
		}
		for _, a := range obj.Attachments {
			if a.PrimaryScale == f.Export {
				return a, f.Export
			}
		}
	}
	return EffectAttachment{}, 0
}

// readPropertyEffects reads the "Full Body Effects" of the decompressed `pbfx` tag `tag`.
func readPropertyEffects(tag []byte) ([]PropertyEffect, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, err
	}
	r, err := n.root()
	if err != nil {
		return nil, err
	}
	b, nb, err := n.records(r, pbfxOffEffects, pbfxRecordStride)
	if err != nil {
		return nil, err
	}
	var out []PropertyEffect
	for k := 0; k < nb; k++ {
		o := k * pbfxRecordStride
		fx, g := tagRef(b, o+pbfxOffEffectRefr)
		if fx != 0 && g != groupEffect {
			return nil, fmt.Errorf("full body effect %d: reference of group %q", k, g)
		}
		out = append(out, PropertyEffect{Property: uint32(u32(b, o+pbfxOffProperty)), Priority: finite(f32At(b, o+pbfxOffPriority)), Effect: fx})
	}
	return out, nil
}

// bipedShieldEffectsRef is the `pbfx` tag a `bipd`'s root names at +0x514 (0 for none), its group
// checked.
func bipedShieldEffectsRef(tag []byte) (uint32, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return 0, err
	}
	r, err := n.root()
	if err != nil {
		return 0, err
	}
	root := n.bytes(r)
	if len(root) <= bipdOffEffects {
		return 0, fmt.Errorf("root of %d bytes", len(root))
	}
	id, g := tagRef(root, bipdOffEffects)
	if id != 0 && g != groupBipedEffects {
		return 0, fmt.Errorf("reference at +0x514 of group %q", g)
	}
	return id, nil
}

// BipedShieldEffects reads the shield and body looks of the biped tag `id`.
func (gm *Game) BipedShieldEffects(id uint32) (*BipedShieldEffects, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupBiped {
		return nil, fmt.Errorf(`library: %08x is not a %q tag of the modules`, id, GroupBiped)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: biped %08x: %w", id, err)
	}
	var pbfx []byte
	pid, err := bipedShieldEffectsRef(tag)
	if err != nil {
		return nil, fmt.Errorf("library: biped %08x: %w", id, err)
	}
	if pid != 0 {
		pbfx, err = gm.idx.Extract(pid)
		if err != nil {
			return nil, fmt.Errorf("library: biped %08x pbfx %08x: %w", id, pid, err)
		}
	}
	return ReadBipedShieldEffects(id, tag, pbfx)
}
