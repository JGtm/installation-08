// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's variant_objects.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// The objects a model variant attaches. A `hlmt` variant's `objects` block names, per record, an
// object tag the game creates with the model and poses at one of the render model's markers. A
// render model with no section (ErrNoSections) draws nothing of its own: what the game shows for
// its object is those attached objects, and that is what ObjectModel draws for it (attachedModel).
// The BTB weapon pod mover (machine b5683e48, model hlmt 71dc2741, render model mode 37406072) is
// one: an empty model of 2 nodes and 5 markers whose default variant attaches two `bloc` objects,
// the pod halves 42207405 and 9938e34e.
//
// Layout (hlmt variants block as in spartan.go):
//
//	variant record, 364 bytes: name StringID +0, regions TagBlock +0x34, objects TagBlock +0x48
//	object record, 72 bytes: parent marker StringID +0, child marker StringID +4, child variant
//	  StringID +8, child object tag reference +12 (28 bytes: GlobalID +20, group +32), a second
//	  tag reference +40 (null on every record measured), +68..+72 not read
//
// Measured 2026-11-21 over every `hlmt` of the installation that names one of the 11 render models
// with no section: 3 of them carry objects in their first variant (4 records in all, every child
// a `bloc`, every child marker and child variant 0). Attachments of render models that have
// sections of their own are not drawn: ObjectModel follows them only for an empty model. Only the
// pod mover's parent markers have their instances on region -1: render models 0d81af23 and
// bc4b0194 each attach one `bloc` (8600c8df, 09793588) at marker d8f9892c, whose only instance is
// on region 0 permutation 0; their objects name no variant, so attachmentInstance poses them on
// the default piece of a region the selection does not name.

import (
	"fmt"
)

// Layout of a variant's objects block.
const (
	variantOffObjects       = 0x48
	variantObjectStride     = 72
	variantObjectOffParent  = 0
	variantObjectOffChild   = 4
	variantObjectOffVariant = 8
	variantObjectOffObject  = 12
)

// maxAttachmentDepth bounds the attachments followed: an attached object whose render model has no
// section attaches its own objects in turn, up to this depth (a cycle stops there).
const maxAttachmentDepth = 4

// VariantObject is one object a model variant attaches: the object tag Object (of group Group)
// posed at the render model's marker ParentMarker. ChildMarker and ChildVariant are the record's
// other two StringIDs (0 on every record measured).
type VariantObject struct {
	ParentMarker, ChildMarker, ChildVariant uint32
	Object                                  uint32
	Group                                   string
}

// readVariantObjects returns the objects that variant `name` of a decompressed `hlmt` attaches;
// name 0, or a name the hlmt does not carry, reads its first variant. Nil for a hlmt without
// variants or a variant without objects; an error for a header that does not validate or an
// objects block that is not a whole number of records.
func readVariantObjects(hlmt []byte, name uint32) ([]VariantObject, error) {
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
		k := 0
		for j := 0; name != 0 && j < len(vars)/variantStride; j++ {
			if uint32(u32(vars, j*variantStride)) == name {
				k = j
				break
			}
		}
		return variantObjectsOf(ti, targets[i], k)
	}
	return nil, nil
}

// variantObjectsOf decodes the objects block of the variant of index k of block `block`.
func variantObjectsOf(ti tagInfo, block, k int) ([]VariantObject, error) {
	recs, n := ti.fieldRecords(block, k*variantStride+variantOffObjects)
	if n == 0 || recs == nil {
		return nil, nil
	}
	if len(recs) != n*variantObjectStride {
		return nil, fmt.Errorf("library: %d variant objects on %d bytes", n, len(recs))
	}
	out := make([]VariantObject, 0, n)
	for r := 0; r < n; r++ {
		rec := recs[r*variantObjectStride : (r+1)*variantObjectStride]
		id, group := tagRef(rec, variantObjectOffObject)
		if id == 0 {
			continue
		}
		out = append(out, VariantObject{
			ParentMarker: uint32(u32(rec, variantObjectOffParent)),
			ChildMarker:  uint32(u32(rec, variantObjectOffChild)),
			ChildVariant: uint32(u32(rec, variantObjectOffVariant)),
			Object:       id,
			Group:        group,
		})
	}
	return out, nil
}

// LOCAL-CHANGE (onyx): the attachment placement on a decoded render model (attachmentInstance,
// attachmentPose, attachedModel, attachedPart) is not ported: I08 places mounts with its own reader.
