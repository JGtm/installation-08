// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's objects.go
// (infinite-library 85a64c2, 2026-11-22).
package library

// The game's objects as the game data builds them: an object tag (a weapon, a vehicle, a biped, a
// crate, a piece of scenery...) names one model (`hlmt`); the model names its render model
// (`mode`) and, optionally, its animation graph (`jmad`); the object names the model variant it is
// drawn in by default. Animations are a property of the object, through its model; an object
// whose model names no graph (most crates and scenery) is a static model.
//
// Layout, read from fixed fields (no byte scan), measured on every tag of the tested build:
//
//	object root record (every object group shares it):
//	  +0x10 object type, u16: the index of the group in the game's object type enumeration
//	        (bipd 0, vehi 1, weap 2, eqip 3, proj 5, scen 6, mach 7, ctrl 8, bloc 10, crea 11);
//	        every tag of a group holds its group's value
//	  +0x70 default model variant, a StringID (0: none named)
//	  +0x78 model, a tag reference to a `hlmt`
//	  +0xe8 the object's name, a StringID (0: none; set on 411 objects of the tested build:
//	        bipeds, vehicles, weapons, equipment, projectiles, a few crates); the string tables
//	        give the text of most (ObjectNames)
//	tag reference (28 bytes): +0x08 GlobalID (0xffffffff: none), +0x14 group, a four character
//	  code as a u32 ('hlmt' is 0x686c6d74)
//	model (`hlmt`) root record: +0x10 render model (`mode`), +0x48 animation graph (`jmad`), both
//	  tag references
//
// An object group is recognized by its tags, never by name: a group whose root records carry a
// `hlmt` reference at +0x78 and the same object type at +0x10 in every tag (objectGroupOf).

import (
	"fmt"
	"sync"
)

// Layout of an object tag's root record and of a tag reference.
const (
	objOffType           = 0x10
	objOffDefaultVariant = 0x70 // as in the biped (bipdOffDefaultVariant, characters.go, not ported)
	objOffModel          = 0x78
	objRootMinSize       = objOffModel + tagRefSize
	objOffName           = 0xe8

	tagRefSize     = 0x1c
	tagRefOffID    = 0x08
	tagRefOffGroup = 0x14
	// tagRefNone is the GlobalID of an empty reference.
	tagRefNone = 0xffffffff
)

// Layout of a model's (`hlmt`) root record.
const (
	hlmtOffRenderModel = 0x10
	hlmtOffAnimation   = 0x48
	hlmtRootMinSize    = hlmtOffAnimation + tagRefSize
)

// groupProbeTags bounds the tags of a group read to decide whether it is an object group.
const groupProbeTags = 64

// Object is one object tag and what the game data draws and plays for it.
type Object struct {
	// ID is the object tag's GlobalID and Group its tag group (four characters, such as "weap").
	ID    uint32
	Group string
	// Type is the object type the tag holds (root +0x10): an index of the game's object type
	// enumeration (ObjectTypeWords).
	Type int
	// Model is the `hlmt` the object names (root +0x78), RenderModel the `mode` that model names
	// (+0x10 of its root), Graph the `jmad` it names (+0x48); 0 when the reference is empty or
	// names a tag the modules do not hold.
	Model, RenderModel, Graph uint32
	// NamedVariant is the default model variant the object names (root +0x70, a StringID; 0 for
	// none); Variant is the variant it is drawn in (drawnVariant): the same when the model carries
	// a variant of that name, else, for a weapon, the model's variant "default" when it has one,
	// else 0 (the render model then draws the first permutation of each region).
	NamedVariant, Variant uint32
	// Name is the StringID naming the object (root +0xe8; 0 for none). ObjectNames resolves it.
	Name uint32
	// RaniGraphs are, for a biped, the graphs it names through its `Rani` tags (references found
	// by scanning those tags' words, as Characters does), without Graph.
	RaniGraphs []uint32
	// Classes are the export names (StringIDs) of the object's constant functions (objectClasses):
	// how the game names its character class (`brute_chieftain`).
	Classes []uint32
	// AnimFolder is the folder of the animation files its tag and its model's name (animsetFolder,
	// `brute_chieftain`, `rat`); "" for none.
	AnimFolder string
	// Weapons are, for a vehicle, the weapons its tag references (references found by scanning its
	// words); nil for the other groups.
	Weapons []uint32
	// Projectiles are, for a weapon, the projectiles its tag references (the ones it fires); Inert
	// says a weapon's tag references no effect, sound, damage effect or projectile (weaponRefs).
	// nil and false for the other groups: a grenade's own eqip->proj link is not a tag-byte
	// reference (proven absent on the real pickup tags, internal/viewer's
	// TestEquipmentProjectileLink), so it is resolved at the viewer layer instead, by render model
	// and name, where names are already available (internal/viewer/object_source.go).
	Projectiles []uint32
	Inert       bool
	// EquipmentName is, for equipment, the name StringID of its first name record, and Script the
	// name of the script it runs (equipment_names.go); 0 and "" for none and for the other groups.
	EquipmentName uint32
	Script        string
}

// Animated reports whether the object has an animation graph, through its model or its `Rani`
// tags.
func (o Object) Animated() bool { return o.Graph != 0 || len(o.RaniGraphs) > 0 }

// Graphs returns the object's animation graphs: its model's, then those of its `Rani` tags.
func (o Object) Graphs() []uint32 {
	var out []uint32
	if o.Graph != 0 {
		out = append(out, o.Graph)
	}
	return append(out, o.RaniGraphs...)
}

// objectIndex holds, once read, every object of the index.
type objectIndex struct {
	mu     sync.Mutex
	read   bool
	groups []string
	all    []Object
}

// tagRef reads the GlobalID and group of the tag reference at offset o of b; 0 and "" for an
// empty reference.
func tagRef(b []byte, o int) (uint32, string) {
	id := uint32(u32(b, o+tagRefOffID))
	if id == tagRefNone {
		return 0, ""
	}
	return id, fourCC(uint32(u32(b, o+tagRefOffGroup)))
}

// fourCC turns a group code read as a little-endian u32 into its four characters; "" when one is
// not printable.
func fourCC(v uint32) string {
	b := []byte{byte(v >> 24), byte(v >> 16), byte(v >> 8), byte(v)}
	for _, c := range b {
		if c < 0x20 || c > 0x7e {
			return ""
		}
	}
	return string(b)
}

// rootRecord returns the root record of a decompressed tag.
func rootRecord(tag []byte) ([]byte, error) {
	ti, err := bestTagInfo(tag)
	if err != nil {
		return nil, err
	}
	root, err := ti.rootBlockIndex()
	if err != nil {
		return nil, err
	}
	abs, size := ti.blockAbs(root)
	if abs < 0 || size < 0 || abs+size > len(tag) {
		return nil, fmt.Errorf("root record out of the tag")
	}
	return tag[abs : abs+size], nil
}

// objectRoot reads an object tag's type and its model reference; ok is false when the root record
// is too short to be an object's or the reference there is neither empty nor a `hlmt`.
func objectRoot(root []byte) (typ int, model uint32, ok bool) {
	if len(root) < objRootMinSize {
		return 0, 0, false
	}
	id, grp := tagRef(root, objOffModel)
	if id != 0 && grp != groupModel {
		return 0, 0, false
	}
	return int(u16(root, objOffType)), id, true
}

// objectGroupOf decides from its tags whether a group is an object group: among its first
// groupProbeTags readable tags, every root record has an object's shape (objectRoot) with the same
// type, and at least one names a model. It returns that type.

// LOCAL-CHANGE (onyx): the object enumeration (objectGroupOf, ObjectGroups, Objects, loadObjects,
// readObject, raniGraphs) is not ported: the vehicle chain reads one object at a time (vehicle_chain.go).

// hlmtRefs is what a model names: its render model and graph, and its tag bytes (for variants).
type hlmtRefs struct {
	renderModel, graph uint32
	tag                []byte
	err                error
}

// defaultVariantName is the StringID "default", the model variant a weapon is drawn in when its
// tag names none its model carries.
var defaultVariantName = HashName("default")

// drawnVariant returns the model variant object o is drawn in (Object.Variant): the one it names
// when its model (`hlmt`, already decompressed) carries it; else, for a weapon or a vehicle, the model's variant
// "default" when it carries one, the variant the weapon cores' themes name (23 of the 24 weapon
// records of the customization globals name "default", the other the variant its object names:
// census_weapon_looks_gamefiles_test.go); else 0 (the first permutation of each region). A
// weapon's first permutations can draw a piece its default variant hides: the S7 Sniper's region
// a19a2a17 has one permutation, ee971fba, a Flood growth only the kit of that name draws.
func drawnVariant(o Object, hlmt []byte) uint32 {
	if hlmt == nil {
		return 0
	}
	if o.NamedVariant != 0 {
		if _, ok, err := readModelVariant(hlmt, o.NamedVariant); err == nil && ok {
			return o.NamedVariant
		}
	}
	// A vehicle follows the same rule: the Warthog fe32c0f4 names no variant, and its first
	// permutations draw the spiked bumper the model's "default" variant leaves off (found by
	// Installation 08, 2026-11-22; infinite-library 1bf021a).
	if o.Group == GroupWeapon || o.Group == GroupVehicle {
		if _, ok, err := readModelVariant(hlmt, defaultVariantName); err == nil && ok {
			return defaultVariantName
		}
	}
	return 0
}

// readModelRefs reads the render model and graph a `hlmt` names; a reference to a tag of another
// group or absent from the modules is left 0.
func (gm *Game) readModelRefs(model uint32) hlmtRefs {
	tag, err := gm.idx.Extract(model)
	if err != nil {
		return hlmtRefs{err: err}
	}
	root, err := rootRecord(tag)
	if err != nil || len(root) < hlmtRootMinSize {
		return hlmtRefs{tag: tag, err: err}
	}
	out := hlmtRefs{tag: tag}
	if id, grp := tagRef(root, hlmtOffRenderModel); grp == GroupRenderModel {
		if g, _, ok := gm.idx.Lookup(id); ok && g == GroupRenderModel {
			out.renderModel = id
		}
	}
	if id, grp := tagRef(root, hlmtOffAnimation); grp == GroupAnimationGraph {
		if g, _, ok := gm.idx.Lookup(id); ok && g == GroupAnimationGraph {
			out.graph = id
		}
	}
	return out
}
