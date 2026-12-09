// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's vehicle_mounts.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// What a model (`hlmt`) says of the child objects it mounts at a marker: a weapon's HUD frame,
// an accessory, or (the question this reader was written to answer) a vehicle's separately
// tagged turret.
//
// LAYOUT: Z-15's `hlmt.xml` (cited, not vendored) declares the record inside each model VARIANT
// (name, style, its own "regions" block, then, as a sibling of regions, "objects"): parent marker
// (StringID), child marker (StringID), child variant name (StringID), child object (a tag
// reference), child configuration (a tag reference), the damage section it is tied to, and two
// flags (enable physics, share bones with parent) -- in that field order. This reader uses the
// SAME pinned offsets as variant_objects.go's readVariantObjects (hlmtOffVariants, variantStride,
// variantOffObjects, variantObjectStride, spartan.go/variant_objects.go), not a dynamic byte scan:
// readVariantObjects is proven on real extracted hlmt tags (TestReadVariantObjects on gamefiles
// data through census_render_models_gamefiles_test.go), and `hlmt` is one schema shared by every
// model regardless of which object group references it, so the "objects" field sits at the same
// record offset for a vehicle's model as for any other.
//
// CORRECTED (this pass): the previous version of this file walked every TagBlock field a model's
// root (and its own targets) owned, looking for one shaped like a mount array, and refused models
// where more than one field matched (ErrAmbiguousMounts) -- the Warthog (daf7f543), Wraith, Falcon
// and Shade Turret's primary models. That ambiguity was a reader artifact, not a real conflict in
// the data: those models carry several sibling TagBlock fields whose records legitimately hold
// tag references (dialogue arrays, node-graph overrides, ...), so the dynamic scan found more than
// one plausible candidate and declined to guess. Reading the "objects" field at its pinned record
// offset, one variant at a time, never hits that ambiguity: docs/SOLVED.md records the resolved
// per-variant mount tables.

import "fmt"

// ModelMount is one child object a model variant mounts at a marker of its render model.
type ModelMount struct {
	// ParentMarker is the marker of the mounting model (e.g. the Warthog chassis's "turret"
	// marker); ChildMarker the marker of the child model that lands there.
	ParentMarker, ChildMarker, ChildVariant uint32
	// ChildObject is the mounted object's GlobalID (ChildGroup its group, "vehi" for a turret);
	// ChildConfiguration an optional second reference (0 and "" for none).
	ChildObject             uint32
	ChildGroup              string
	ChildConfiguration      uint32
	ChildConfigurationGroup string
	// DamageSection is the model-level damage section index (hlmt.xml "damage section", -1 for
	// none) this mount is tied to; Flags is the record's "enable physics"/"share bones with
	// parent" byte (bit 0 enable physics, bit 1 share bones with parent).
	DamageSection int16
	Flags         uint8
}

// FlagEnablePhysics and FlagShareBonesWithParent are the bits of ModelMount.Flags (hlmt.xml
// "objects" record flags, in that order).
const (
	FlagEnablePhysics        uint8 = 1 << 0
	FlagShareBonesWithParent uint8 = 1 << 1
)

// Layout of a mount record inside a variant's "objects" block (hlmt.xml field order; the same
// 72-byte record variant_objects.go's VariantObject reads the first part of).
const (
	mountOffParent        = variantObjectOffParent
	mountOffChild         = variantObjectOffChild
	mountOffVariant       = variantObjectOffVariant
	mountOffObject        = variantObjectOffObject
	mountOffConfiguration = variantObjectOffObject + tagRefSize
	mountOffDamageSection = mountOffConfiguration + tagRefSize
	mountOffFlags         = mountOffDamageSection + 2
	mountRecordSize       = variantObjectStride
)

// ModelVariant is one named model variant (hlmt.xml "variants" record: name, style) and the
// child objects its own "objects" block mounts.
type ModelVariant struct {
	Index       int
	Name, Style uint32
	Mounts      []ModelMount
}

// readModelVariants reads every named variant of the decompressed model `hlmt` and the mounts
// each one's own "objects" block carries, at the pinned hlmt.xml offsets (hlmtOffVariants,
// variantStride, variantOffObjects, mountRecordSize). An "objects" block whose byte length is not
// a whole number of mountRecordSize-sized records is an error, never a guess (the same contract
// readVariantObjects holds).
func readModelVariants(hlmt []byte) ([]ModelVariant, error) {
	ti, err := bestTagInfo(hlmt)
	if err != nil {
		return nil, fmt.Errorf("library: hlmt header: %w", err)
	}
	offs, targets, err := ti.rootBlockRefs()
	if err != nil {
		return nil, err
	}
	for i, o := range offs {
		if o != hlmtOffVariants || targets[i] < 0 {
			continue
		}
		vars := ti.blockBytes(targets[i])
		if len(vars) < variantStride || len(vars)%variantStride != 0 {
			return nil, fmt.Errorf("library: hlmt variants block of %d bytes, not a multiple of %d", len(vars), variantStride)
		}
		out := make([]ModelVariant, 0, len(vars)/variantStride)
		for k := 0; k < len(vars)/variantStride; k++ {
			rec := vars[k*variantStride : (k+1)*variantStride]
			v := ModelVariant{Index: k, Name: uint32(u32(rec, 0)), Style: uint32(u32(rec, 4))}
			mounts, err := readModelMountsOf(ti, targets[i], k)
			if err != nil {
				return nil, fmt.Errorf("library: variant %d objects: %w", k, err)
			}
			v.Mounts = mounts
			out = append(out, v)
		}
		return out, nil
	}
	return nil, nil
}

// readModelMountsOf decodes the "objects" block of variant index k of the variants block
// `block`, at the pinned record layout (mountOff* above).
func readModelMountsOf(ti tagInfo, block, k int) ([]ModelMount, error) {
	recs, n := ti.fieldRecords(block, k*variantStride+variantOffObjects)
	if n == 0 || recs == nil {
		return nil, nil
	}
	if len(recs) != n*mountRecordSize {
		return nil, fmt.Errorf("library: %d mount records on %d bytes", n, len(recs))
	}
	var out []ModelMount
	for r := 0; r < n; r++ {
		rec := recs[r*mountRecordSize : (r+1)*mountRecordSize]
		id, g := tagRef(rec, mountOffObject)
		if id == 0 {
			continue
		}
		m := ModelMount{
			ParentMarker:  uint32(u32(rec, mountOffParent)),
			ChildMarker:   uint32(u32(rec, mountOffChild)),
			ChildVariant:  uint32(u32(rec, mountOffVariant)),
			ChildObject:   id,
			ChildGroup:    g,
			DamageSection: int16(u16(rec, mountOffDamageSection)),
			Flags:         rec[mountOffFlags],
		}
		m.ChildConfiguration, m.ChildConfigurationGroup = tagRef(rec, mountOffConfiguration)
		out = append(out, m)
	}
	return out, nil
}

// ModelVariants reads the model `id`'s named variants and the child objects each one mounts.
func (gm *Game) ModelVariants(id uint32) ([]ModelVariant, error) {
	if grp, _, ok := gm.idx.Lookup(id); !ok || grp != groupModel {
		return nil, fmt.Errorf("library: %08x is not a %q tag of the modules", id, groupModel)
	}
	tag, err := gm.idx.Extract(id)
	if err != nil {
		return nil, fmt.Errorf("library: model %08x: %w", id, err)
	}
	return readModelVariants(tag)
}

// ModelMounts reads the child objects the model `id`'s first (index 0) named variant mounts; nil,
// nil for a model without variants or without one that mounts anything. Use ModelVariants for
// every variant's own mounts (the default/gauss/rocket/unarmed/... swap a chassis's turret makes).
func (gm *Game) ModelMounts(id uint32) ([]ModelMount, error) {
	variants, err := gm.ModelVariants(id)
	if err != nil || len(variants) == 0 {
		return nil, err
	}
	return variants[0].Mounts, nil
}
