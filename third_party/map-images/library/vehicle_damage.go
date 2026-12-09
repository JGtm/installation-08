// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's vehicle_damage.go
// (infinite-library 1bf021a, 2026-11-22).
package library

// How a vehicle takes damage: the damage sections of its `vehi` tag and the effects they name.
//
// LAYOUT (measured on the Warthog, Ghost, Banshee, Scorpion and Wraith `vehi` tags of the base
// game; docs/SOLVED.md "Vehicle damage and destruction"): the vehi's root holds a TagBlock at
// field +0xab8 whose records are the damage sections, 632 bytes each. A record carries the
// section's StringID at +0x10 and its plain-ASCII name in a 32-byte buffer at +0x14
// ("warthog_d", "scorpion_b_d_l", ...), and a nested TagBlock at its own field +0x11c holding a
// single tag reference: the section's `trak` tracker (zero on sections that carry none). The
// trackers are shared between vehicles (three of them serve all five), so they are the vehicle
// family's damage smoke and fire, placed at the section's marker at runtime; their role is
// inferred, the tracker ids confirmed.
//
// The vehi's root also names, at field +0xd68, one `effe` per vehicle family (the Warthog and
// Banshee share one, the Scorpion and Wraith another; the Ghost has its own): a large particle
// effect with a light, a sound and three effect generators that draws. It is the destruction
// explosion; the role is inferred from the effect's shape, the reference confirmed. The wreck
// itself is not an effect: it is the model's `destroyed` variant (docs/SOLVED.md "Vehicle
// effects and moving parts").

import "fmt"

// vehi fields (pinned offsets, measured on five real vehicles).
const (
	vehiOffDamage    = 0xab8 // the damage-sections TagBlock of the root
	vehiOffExplosion = 0xd68 // the vehicle's root `effe` reference (the destruction explosion)
	dmgRecordSize    = 0x278 // 632 bytes per damage-section record
	dmgOffNameID     = 0x10  // the section's StringID
	dmgOffName       = 0x14  // the plain-ASCII name, in a 32-byte buffer
	dmgNameBuffer    = 32
	dmgOffTracker    = 0x11c // the record's nested TagBlock field (the `trak` tracker reference)
)

// DamageSection is one damage section of a vehicle's `vehi` tag.
type DamageSection struct {
	// Name is the section's StringID; NameText the plain-ASCII name stored beside it
	// ("warthog_d", "scorpion_b_d_l", ...).
	Name     uint32
	NameText string
	// Tracker is the section's `trak` tracker (0 when the section carries none).
	Tracker uint32
}

// VehicleDamage is what a `vehi` tag says of being damaged and destroyed.
type VehicleDamage struct {
	// Destruction is the vehi's root effect reference (0 when the vehicle names none): the
	// vehicle family's destruction explosion (inferred role, confirmed reference).
	Destruction uint32
	// Sections, in record order.
	Sections []DamageSection
}

// readVehicleDamage decodes the damage sections and the destruction effect of a decompressed
// `vehi` tag at the pinned offsets above. A damage block whose byte length is not the declared
// count times the 632-byte stride is an error, never a guess (the same contract
// readModelVariants holds).
func readVehicleDamage(vehi []byte) (*VehicleDamage, error) {
	ti, err := bestTagInfo(vehi)
	if err != nil {
		return nil, fmt.Errorf("library: vehi header: %w", err)
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return nil, err
	}
	rb := ti.blockBytes(root)
	if rb == nil || len(rb) < vehiOffExplosion+tagRefSize {
		return nil, fmt.Errorf("library: vehi root of %d bytes, before the effect field", len(rb))
	}
	exp, g := tagRef(rb, vehiOffExplosion)
	if exp != 0 && exp != tagRefNone && g != "effe" {
		return nil, fmt.Errorf("library: vehi root field +%#x names a %q, not an effect", vehiOffExplosion, g)
	}
	if exp == tagRefNone {
		exp = 0
	}
	vd := &VehicleDamage{Destruction: exp}
	recs, n := ti.fieldRecords(root, vehiOffDamage)
	if recs == nil || n == 0 {
		return vd, nil
	}
	if len(recs) != n*dmgRecordSize {
		return nil, fmt.Errorf("library: %d damage sections on %d bytes, not a multiple of %d", n, len(recs), dmgRecordSize)
	}
	for k := 0; k < n; k++ {
		rec := recs[k*dmgRecordSize : (k+1)*dmgRecordSize]
		s := DamageSection{Name: uint32(u32(rec, dmgOffNameID))}
		buf := rec[dmgOffName : dmgOffName+dmgNameBuffer]
		for i, c := range buf {
			if c == 0 {
				s.NameText = string(buf[:i])
				break
			}
		}
		s.Tracker = trackerOf(ti, root, vehiOffDamage, k)
		vd.Sections = append(vd.Sections, s)
	}
	return vd, nil
}

// trackerOf reads the `trak` tracker the k-th damage-section record names in its own nested
// TagBlock (field dmgOffTracker + k*dmgRecordSize of the damage block); 0 when the block is
// empty.
func trackerOf(ti tagInfo, root, damageField, k int) uint32 {
	blk := ti.subBlockTarget(root, damageField)
	tr, _ := ti.fieldRecords(blk, dmgOffTracker+k*dmgRecordSize)
	if tr == nil || len(tr) < tagRefSize {
		return 0
	}
	id, g := tagRef(tr, 0)
	if g != "trak" {
		return 0
	}
	return id
}

// VehicleDamage reads the damage sections and the destruction effect of the vehicle `id`.
func (gm *Game) VehicleDamage(id uint32) (*VehicleDamage, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != GroupVehicle {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, GroupVehicle)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: vehicle %08x: %w", id, err)
	}
	return readVehicleDamage(tag)
}
