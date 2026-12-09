// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, the attachment half of The Library's
// crate_effects.go ReadCrateEffects (infinite-library, 2026-12-01), for every object group.
package library

// What a placed object (a Forge `bloc`, `scen` or `mach`) carries as its own effects: the records
// of the shared `object` base's attachments block (root +0x248, 208-byte records) whose type
// (+0x04) is an `effe`, with the marker (+0xc0), the two scale functions
// (+0xc8, +0xcc), the flags byte (+0xc5) and the model variants the record is created for (+0xac). The Library measured the
// layout on all 4994 `bloc` tags (crate_effects.go); the base is shared, so scen and mach read the
// same way (weapon_effects.go ReadObjectEffects). Example: bloc e15ba42b "Gravity Lift
// (Invisible)" carries six effe attachments (77778b1a twice, 5ad602d6, 52c2aaa2 twice, 1461b079),
// each for its own list of model variants.

import "fmt"

// PlacedObjectEffects reads the effect attachments and the object functions of the decompressed
// object tag `tag` (GlobalID id, any object group). Attachments whose type is not an `effe` are left
// out.
func PlacedObjectEffects(id uint32, tag []byte) (*WeaponEffects, error) {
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
	att, na, err := n.records(r, weapOffAttachments, weapAttachmentSize)
	if err != nil {
		return nil, fmt.Errorf("library: object %08x attachments: %w", id, err)
	}
	ab := n.tagBlock(r, weapOffAttachments)
	for k := 0; k < na; k++ {
		o := k * weapAttachmentSize
		var variants []uint32
		if ab >= 0 {
			if vn, nv, err := n.records(ab, o+weapAttachOffVariants, weapAttachVariantSize); err == nil {
				for v := 0; v < nv; v++ {
					if vid := uint32(u32(vn, v*weapAttachVariantSize)); vid != 0 {
						variants = append(variants, vid)
					}
				}
			}
		}
		// The record's type (+0x04) only: +0x90 ("override type" in Z-15, the Library's secondary
		// slot) is not what the game creates (exe 0x140703918 reads +0x20, else +0x04); its use is OPEN.
		fx, g := tagRef(att, o+weapAttachOffType)
		if fx == 0 || g != groupEffect {
			continue
		}
		w.Attachments = append(w.Attachments, EffectAttachment{Effect: fx, Marker: uint32(u32(att, o+weapAttachOffMarker)),
			PrimaryScale: uint32(u32(att, o+weapAttachOffPrimary)), SecondScale: uint32(u32(att, o+weapAttachOffSecondary)),
			Variants: variants, Flags: att[o+weapAttachOffFlags]})
	}
	if err := w.objectFunctions(n, r, id); err != nil {
		return nil, err
	}
	return w, nil
}

// DrawnIn reports whether the attachment is created for model variant `variant`: an attachment
// with no variant names is created for every variant.
func (a EffectAttachment) DrawnIn(variant uint32) bool {
	if len(a.Variants) == 0 {
		return true
	}
	for _, v := range a.Variants {
		if v == variant {
			return true
		}
	}
	return false
}
