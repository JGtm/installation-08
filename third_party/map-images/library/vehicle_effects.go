// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's vehicle_effects.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// What a vehicle (`vehi`) tag says of its idle effects: the object attachments (an effect at a
// marker of its model, gated by up to two object functions) and the object functions that gate
// them. A vehicle's own moving parts (wheels, suspension, turret yaw/pitch, flight surfaces,
// hover) are not effects at all: they are `vehi`/`unit` PHYSICS fields (named nodes the engine
// rotates or translates directly), not read here. See docs/SOLVED.md "Vehicle effects and
// moving parts" for the verdict and its evidence.
//
// LAYOUT: both blocks are declared on the shared `obje` base (Z-15 `obje.xml`, cited, not
// vendored: "functions" then "attachments", in that order, before any group-specific field), the
// same base weap.go's attachments/functions sit on (weapon_effects.go: root +0x1d4 functions,
// root +0x248 attachments, same record shapes). Measured here on every named vehicle of the
// tested build (census_vehicle_effects_gamefiles_test.go): a vehicle's attachments and functions
// read at the identical offsets, because the compiled `obje` prefix precedes every group's own
// fields (objects.go's root +0x78 model reference is the same evidence for the same reason). A
// vehicle's root record is larger than a weapon's (its own `unit`/`vehi` fields follow), so, unlike
// weap.go, no fixed root size is enforced.

import "fmt"

// VehicleEffects is what the reader takes of a vehicle tag's idle effects.
type VehicleEffects struct {
	ID          uint32
	Attachments []EffectAttachment
	Functions   []ObjectFunction
}

// IdleAttachments returns the attachments that are idle effects: scaled by a function (see
// WeaponEffects.IdleAttachments; an attachment with no primary scale runs by its own rule, such
// as a change-color decal, not as a gated idle effect).
func (v *VehicleEffects) IdleAttachments() []EffectAttachment {
	var out []EffectAttachment
	for _, a := range v.Attachments {
		if a.PrimaryScale != 0 {
			out = append(out, a)
		}
	}
	return out
}

// ReadVehicleEffects reads the effect fields of the decompressed `vehi` tag `tag` (GlobalID id).
func ReadVehicleEffects(id uint32, tag []byte) (*VehicleEffects, error) {
	n, err := newTagNavigator(tag)
	if err != nil {
		return nil, fmt.Errorf("library: vehicle %08x: %w", id, err)
	}
	r, err := n.root()
	if err != nil {
		return nil, fmt.Errorf("library: vehicle %08x: %w", id, err)
	}
	if size := len(n.bytes(r)); size < weapOffAttachments+weapAttachmentSize {
		return nil, fmt.Errorf("library: vehicle %08x: root of %d bytes, too short for the shared obje base", id, size)
	}
	v := &VehicleEffects{ID: id}
	att, na, err := n.records(r, weapOffAttachments, weapAttachmentSize)
	if err != nil {
		return nil, fmt.Errorf("library: vehicle %08x attachments: %w", id, err)
	}
	for k := 0; k < na; k++ {
		o := k * weapAttachmentSize
		fx, g := tagRef(att, o+weapAttachOffType)
		if fx == 0 || g != groupEffect {
			continue
		}
		v.Attachments = append(v.Attachments, EffectAttachment{Effect: fx, Marker: uint32(u32(att, o+weapAttachOffMarker)),
			PrimaryScale: uint32(u32(att, o+weapAttachOffPrimary)), SecondScale: uint32(u32(att, o+weapAttachOffSecondary))})
	}
	fns, nf, err := n.records(r, weapOffFunctions, weapFunctionSize)
	if err != nil {
		return nil, fmt.Errorf("library: vehicle %08x functions: %w", id, err)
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
		v.Functions = append(v.Functions, f)
	}
	return v, nil
}

// VehicleEffects reads the effect fields of the vehicle tag `id`.
func (gm *Game) VehicleEffects(id uint32) (*VehicleEffects, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupVehicle {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, GroupVehicle)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: vehicle %08x: %w", id, err)
	}
	return ReadVehicleEffects(id, tag)
}
