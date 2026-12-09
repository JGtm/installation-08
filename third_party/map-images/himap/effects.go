// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/effects.go (infinite-library 85a64c2, 2026-11-22).

// Package himap — effects.go: what an effect (`effe`) is made of, read down to the tags its parts
// and particle systems name. A census reader: it lists references, it does not draw anything.
//
// LAYOUT (community definition Z-15/Halo-Infinite-Tag-Editor, Tag_Structures/effe.xml,
// https://github.com/Z-15/Halo-Infinite-Tag-Editor/blob/master/Halo-Infinite-Tag-Editor/Tag_Structures/effe.xml,
// field sizes from that repository's InfiniteRuntimeTagViewer/Halo/TagObjects/TagLayouts.cs; the
// files carry no license and are not vendored). Offsets are the walked sums of those field sizes,
// and every block size below is checked against the live tag on every read:
//
//	root (0x88 bytes)       +0x5c lods block
//	lod (0x8c bytes)        +0x50 locations block (8 bytes: marker name), +0x64 events block
//	event (0x5c bytes)      +0x20 parts block, +0x34 accelerations, +0x48 particle systems block
//	part (0x8c bytes)       +0x0c runtime base group tag (fourCC, reversed), +0x30 `type` tag reference
//	particle system (0x78)  +0x04 `particle` tag reference
//
// A tag block field is 20 bytes, its record count at +0x10; a tag reference is 28 bytes, the
// target GlobalID at +0x08 and the target group's fourCC (reversed) refOffGroupe bytes after it.
//
// MEASURED (2026-11-21, every `effe` of the default and Forge modules, 3439 tags,
// census_effects_gamefiles_test.go): all 3439 decode; every root, lod, event, part and
// particle-system block has exactly the size above times its count; all 8410 part references and
// 15240 particle references resolve in those modules to the group stored beside them; and each
// part's runtime base group (+0x0c) equals its reference's group, or `obje` for the object groups
// (`bloc`, `proj`, `weap`), which places +0x0c and +0x30 independently. The same lod, event and
// system offsets were found by the Installation 08 readers (levels +0x5c of 0x8c, events +0x64
// of 0x5c, systems +0x48 of 0x78), and its pad glow `effe cf098056` reads two `lens` and two
// `gldf` parts here too.
package himap

import "fmt"

// GroupeEffet is the group of an effect.
const GroupeEffet = "effe"

// Layout of an effect (see the header).
const (
	effeRootSize          = 0x88
	effeOffLods           = 0x5c
	effeLodSize           = 0x8c
	effeLodOffEvents      = 0x64
	effeEventSize         = 0x5c
	effeEventOffParts     = 0x20
	effeEventOffSystems   = 0x48
	effePartSize          = 0x8c
	effePartOffBaseGroup  = 0x0c
	effePartOffType       = 0x30
	effeSystemSize        = 0x78
	effeSystemOffParticle = 0x04
	tagRefOffGlobalID     = 0x08
	tagBlockFieldSize     = 0x14
	tagBlockOffCount      = 0x10
	// effeBlockCountMax bounds a block's record count, against a misread count.
	effeBlockCountMax = 1 << 16
	// nullGlobalID is the GlobalID of an empty tag reference.
	nullGlobalID = 0xffffffff
)

// effectRef is one tag reference of an effect: where it sits (lod, event, record index in its
// block), the target GlobalID, the group fourCC stored beside it ("" for a null reference) and,
// for a part, the part's runtime base group tag.
type effectRef struct {
	Lod, Event, Index int
	ID                uint32
	Group             string
	BaseGroup         string
}

// effectContents is an effect's decoded lists: its lod and event counts, every part and every
// particle system across all lods and events, in tag order.
type effectContents struct {
	Lods, Events int
	Parts        []effectRef
	Systems      []effectRef
}

// readEffectContents decodes the parts and particle systems of the `effe` tag `tag`. It refuses
// (error) rather than guesses: any block whose size is not its count times the layout's record
// size, or a non-empty block without data, fails the whole effect.
func readEffectContents(tag []byte) (effectContents, error) {
	var out effectContents
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		return out, err
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return out, err
	}
	if _, size := ti.blockAbs(root); size != effeRootSize {
		return out, fmt.Errorf("effe root of %d bytes, %d expected", size, effeRootSize)
	}
	lods, nLods, err := childBlock(ti, root, effeOffLods, effeLodSize)
	if err != nil {
		return out, fmt.Errorf("lods: %w", err)
	}
	out.Lods = nLods
	for l := range nLods {
		events, nEvents, err := childBlock(ti, lods, l*effeLodSize+effeLodOffEvents, effeEventSize)
		if err != nil {
			return out, fmt.Errorf("lod %d events: %w", l, err)
		}
		out.Events += nEvents
		for e := range nEvents {
			if err := readEventRefs(ti, &out, events, l, e); err != nil {
				return out, fmt.Errorf("lod %d event %d: %w", l, e, err)
			}
		}
	}
	return out, nil
}

// readEventRefs appends the parts and particle systems of event `e` (block `events`, lod `l`).
func readEventRefs(ti tagInfo, out *effectContents, events, l, e int) error {
	parts, nParts, err := childBlock(ti, events, e*effeEventSize+effeEventOffParts, effePartSize)
	if err != nil {
		return fmt.Errorf("parts: %w", err)
	}
	abs, _ := ti.blockAbs(parts)
	for p := range nParts {
		r := abs + p*effePartSize
		ref := readTagRef(ti.tag, r+effePartOffType)
		ref.Lod, ref.Event, ref.Index = l, e, p
		ref.BaseGroup = fourCC(ti.tag[r+effePartOffBaseGroup : r+effePartOffBaseGroup+4])
		out.Parts = append(out.Parts, ref)
	}
	systems, nSystems, err := childBlock(ti, events, e*effeEventSize+effeEventOffSystems, effeSystemSize)
	if err != nil {
		return fmt.Errorf("particle systems: %w", err)
	}
	abs, _ = ti.blockAbs(systems)
	for s := range nSystems {
		ref := readTagRef(ti.tag, abs+s*effeSystemSize+effeSystemOffParticle)
		ref.Lod, ref.Event, ref.Index = l, e, s
		out.Systems = append(out.Systems, ref)
	}
	return nil
}

// childBlock returns the data block and record count of the tag block field at byte `field` of
// the data block `parent` (record index times stride plus the field's offset). An empty block is
// (-1, 0, nil). It fails when the count is implausible, a non-empty block has no data block, or
// the data block is not exactly count x stride bytes.
func childBlock(ti tagInfo, parent, field, stride int) (int, int, error) {
	abs, size := ti.blockAbs(parent)
	if field+tagBlockFieldSize > size || abs+field+tagBlockFieldSize > len(ti.tag) {
		return -1, 0, fmt.Errorf("field +%#x outside its %d-byte block", field, size)
	}
	n := u32(ti.tag, abs+field+tagBlockOffCount)
	if n == 0 {
		return -1, 0, nil
	}
	if n > effeBlockCountMax {
		return -1, 0, fmt.Errorf("count %d", n)
	}
	blk := ti.subBlockTarget(parent, field)
	if blk < 0 || blk >= ti.dataBlocks {
		return -1, 0, fmt.Errorf("%d records without a data block", n)
	}
	bAbs, bSize := ti.blockAbs(blk)
	if bSize != n*stride || bAbs < 0 || bAbs+bSize > len(ti.tag) {
		return -1, 0, fmt.Errorf("%d records in %d bytes, %d per record expected", n, bSize, stride)
	}
	return blk, n, nil
}

// readTagRef reads the tag reference field at `o`: its GlobalID and the group fourCC beside it.
// A null reference has GlobalID nullGlobalID and no group.
func readTagRef(tag []byte, o int) effectRef {
	id := uint32(u32(tag, o+tagRefOffGlobalID))
	if id == nullGlobalID {
		return effectRef{ID: id}
	}
	g := o + tagRefOffGlobalID + refOffGroupe
	return effectRef{ID: id, Group: fourCC(tag[g : g+4])}
}

// fourCC reads a reversed group fourCC; "" when the four bytes are all 0x00 or all 0xff.
func fourCC(b []byte) string {
	if (b[0] == 0 && b[1] == 0 && b[2] == 0 && b[3] == 0) || (b[0] == 0xff && b[1] == 0xff && b[2] == 0xff && b[3] == 0xff) {
		return ""
	}
	return groupeInverse(b)
}
