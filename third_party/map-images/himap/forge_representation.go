// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, the Forge representation rule of The Library's
// docs/research/forge-objects.md, "RepresentationID to model variant" (dig M-variant, main d77cf79a).
// The rule lives here so the mesh export and library.ReadForgeRepresentation (the effects path)
// share it: himap cannot import library (library's tests import himap).
package himap

// A placed Forge object's RepresentationID selects one record of its `food` tag's Object
// Representations block (root +0x34, 92-byte records), matched by the record's Representation Name
// (+0x00); with no match (or no id) the food's Default Representation (root +0x94) is searched, then
// record 0 is taken (exe 0x14061d3fc, 0x142a5b844). The record's Crate Variant (+0x04) is the model
// variant the object gets; 0 falls back to the object tag's default model variant (root +0x70,
// 0x140703d88).

const (
	foodOffRepresentations  = 0x34
	foodRepresentationSize  = 0x5c
	foodOffDefaultRepresent = 0x94
	objetOffVarianteDefaut  = 0x70
)

// ForgeRepresentationIndex is the game's record choice among a food's representation names:
// the record named `rep`, else the one named `def` (the Default Representation), else record 0.
// -1 when there is no record. 0 and 0xffffffff name nothing.
func ForgeRepresentationIndex(names []uint32, rep, def uint32) int {
	if len(names) == 0 {
		return -1
	}
	for _, want := range []uint32{rep, def} {
		if want == 0 || want == 0xffffffff {
			continue
		}
		for k, n := range names {
			if n == want {
				return k
			}
		}
	}
	return 0
}

// racineDuTag returns the bytes of a tag's root record, nil when unreadable.
func racineDuTag(tag []byte) []byte {
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return nil
	}
	r, err := ti.rootBlockIndex()
	if err != nil {
		return nil
	}
	abs, size := ti.blockAbs(r)
	if abs < 0 || size < 0 || abs+size > len(tag) {
		return nil
	}
	return tag[abs : abs+size]
}

// nomsRepresentations reads a food's representation names (block +0x34, in record order) and its
// Default Representation (root +0x94).
func nomsRepresentations(food []byte) (noms []uint32, defaut uint32) {
	if root := racineDuTag(food); len(root) >= foodOffDefaultRepresent+4 {
		defaut = uint32(u32(root, foodOffDefaultRepresent))
	}
	for _, ti := range tagCandidates(food) {
		offs, blocks, err := ti.rootBlockRefs()
		if err != nil {
			continue
		}
		for i, off := range offs {
			if off != foodOffRepresentations {
				continue
			}
			start, size := ti.blockAbs(blocks[i])
			if start < 0 || size < 0 || start+size > len(food) || size%foodRepresentationSize != 0 {
				continue
			}
			for pos := start; pos < start+size; pos += foodRepresentationSize {
				noms = append(noms, uint32(u32(food, pos)))
			}
		}
		return noms, defaut
	}
	return noms, defaut
}

// RepresentationRetenue is the name of the representation record the game takes for a placed
// object of food `food` with RepresentationID `rep` (nil: none); ok is false without a record.
func RepresentationRetenue(food []byte, rep *int32) (uint32, bool) {
	noms, defaut := nomsRepresentations(food)
	var id uint32
	if rep != nil {
		id = uint32(*rep)
	}
	k := ForgeRepresentationIndex(noms, id, defaut)
	if k < 0 {
		return 0, false
	}
	return noms[k], true
}

// varianteParDefautObjet reads an object tag's default model variant (root +0x70, a StringID; 0
// for none).
func varianteParDefautObjet(objet []byte) uint32 {
	root := racineDuTag(objet)
	if len(root) < objetOffVarianteDefaut+4 {
		return 0
	}
	v := uint32(u32(root, objetOffVarianteDefaut))
	if v == 0xffffffff || v == 0xbcbcbcbc {
		return 0
	}
	return v
}
