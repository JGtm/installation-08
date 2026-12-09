// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package objectives

// declared_mode.go — LOCAL-CHANGE (infinite-theater-3d, nit-hud): THE MODE A MATCH DECLARES.
//
// Every mode gate of the replay (flag, skull, hill, zone, bomb, VIP layers) reads this, never a
// pattern of events (capture bursts, captures, steals) and never a keyword in a display name.
// Two declarations exist, and both are read:
//
//   - the match's GameVariantCategory (`MatchInfo.GameVariantCategory` of the match stats), the
//     service's own enum of the variant's mode. Values from the community API clients
//     (dend/grunt `GameVariantCategory.cs`, GravlLift/halo-infinite-api
//     `game-variant-category.ts`); 12 is King of the Hill on every cached KOTH match (grunt
//     names 12 "Bastion" with the summary "King of the Hill", the other client names it KOTH).
//   - the film's own game variant (chunk 0, `InfosDeMatch.Options`): the hashed options the
//     variant's mode script declares. Each mode has its own option set, disjoint from the
//     others on the cached films; a variant carries its mode's whole set plus a few shared ones
//     (the ranked option d53749a6, the Fiesta option 8d9d0ac5).
//
// The category wins when it names a mode. It does not on a container category: Fiesta (9) hosts
// Husky Raid, a CTF variant (05dfe4e9, 25be4832, 311499cf: category 9, CTF option set), and
// None (0) is a film without match stats. There the film's variant decides. When both name a
// mode and disagree, the category still wins and Conflict says so: it is a table error to fix,
// and the census over the cached films (`decfilm`, TestDeclaredModeCensus) lists every one.

import "slices"

// Canonical modes. Family maps each to the objective family of the layers.
const (
	ModeSlayer       = "slayer"
	ModeCTF          = "ctf"
	ModeOddball      = "oddball"
	ModeKOTH         = "koth"
	ModeStrongholds  = "strongholds"
	ModeTotalControl = "total_control"
	ModeLandGrab     = "land_grab"
	ModeAssault      = "assault"
	ModeExtraction   = "extraction"
	ModeVIP          = "vip"
	ModeStockpile    = "stockpile"
	ModeInfection    = "infection"
	ModeElimination  = "elimination"
	ModeFirefight    = "firefight"
	ModeOther        = "other" // a declared mode with no objective layer nor map filter (Grifball, ...)
)

// Where the declaration came from.
const (
	DeclaredByCategory = "category"
	DeclaredByVariant  = "variant_options"
	DeclaredByNothing  = "undeclared"
)

// DeclaredMode is the mode of a match as the match and its film declare it.
type DeclaredMode struct {
	// Mode is the canonical mode ("" when nothing declares one).
	Mode string
	// Family is the objective family of the layers: ObjectiveTypeFlag, Skull, Hill, Zone, Bomb,
	// Vip, or "" for a mode without carried objective (Slayer, Extraction, ...).
	Family string
	// Source says which declaration decided.
	Source string
	// Category is the match's GameVariantCategory (0 when the match stats are absent).
	Category int
	// VariantMode is the mode the film's variant options name ("" when none or several).
	VariantMode string
	// Conflict: the category and the film's variant both name a mode, and not the same one.
	Conflict bool
}

// categoryModes: GameVariantCategory -> canonical mode. Absent: a container (None 0, Forge 2,
// Fiesta 9, Prototype 27, ...) that does not name the mode script.
var categoryModes = map[int]string{
	6: ModeSlayer, 7: ModeOther, 8: ModeElimination, 10: ModeSlayer,
	11: ModeStrongholds, 12: ModeKOTH, 14: ModeTotalControl, 15: ModeCTF, 16: ModeAssault,
	17: ModeExtraction, 18: ModeOddball, 19: ModeStockpile, 20: ModeOther, 21: ModeOther,
	22: ModeInfection, 23: ModeVIP, 24: ModeOther, 25: ModeOther, 26: ModeOther,
	39: ModeLandGrab, 41: ModeOther, 42: ModeFirefight,
}

// variantOptionSets: each mode's option set, the options every cached variant of that mode
// carries (the intersection over its films, the shared ranked and Fiesta options left out).
// Measured 2026-12-01 over the 54 cached films (chunk_00 `InfosDeMatch.Options`).
var variantOptionSets = []struct {
	mode string
	set  []uint32
}{
	{ModeCTF, []uint32{0x203d64f6, 0x2b16b76f, 0x335e1c17, 0x39a2a695, 0x486738e0, 0x5593370e, 0x57ca980e,
		0x6d597d79, 0x80a98a8f, 0x85030c58, 0xcd284eea, 0xdf247dd7, 0xe6f47bc1, 0xf0623736}},
	{ModeOddball, []uint32{0x1c43311a, 0xe5463b68, 0xf216b08a, 0xf37e4ee6}},
	{ModeKOTH, []uint32{0x0ed758f2, 0x28c9cbdd, 0x2c3acf66, 0x495626e1, 0x4dd357b6, 0x59d1b6e6, 0x6f92a41c,
		0x74703beb, 0x7baf2ce9, 0xbff5c0ab, 0xc8ff7749, 0xe211f1ae, 0xf386d3cc, 0xf663e7fc, 0xfe38d1be}},
	{ModeStrongholds, []uint32{0x05063395, 0x09c666be, 0x174dd1bf, 0x29dd302e, 0x3c47d503, 0x3ca8dc42,
		0x70519e56, 0x7062053f, 0x9d933798, 0xc8831e9c, 0xf2393376}},
	{ModeSlayer, []uint32{0x12e5cc5c, 0x185f4770, 0x2edd6f0a, 0x4c4efbf5, 0x4eec1dcb, 0x67e1535a, 0x7c1360a2,
		0x8056d833, 0xe35ebfea}},
}

// ModeOfVariantOptions names the mode whose whole option set the film's variant carries; ""
// when none does, or when more than one does.
func ModeOfVariantOptions(hashes []uint32) string {
	found := ""
	for _, s := range variantOptionSets {
		all := true
		for _, h := range s.set {
			if !slices.Contains(hashes, h) {
				all = false
				break
			}
		}
		if !all {
			continue
		}
		if found != "" {
			return ""
		}
		found = s.mode
	}
	return found
}

// FamilyOfMode is the objective family of a canonical mode.
func FamilyOfMode(mode string) string {
	switch mode {
	case ModeCTF:
		return ObjectiveTypeFlag
	case ModeOddball:
		return ObjectiveTypeSkull
	case ModeKOTH:
		return ObjectiveTypeHill
	case ModeStrongholds, ModeTotalControl, ModeLandGrab:
		return ObjectiveTypeZone
	case ModeAssault:
		return ObjectiveTypeBomb
	case ModeVIP:
		return ObjectiveTypeVip
	default:
		return ""
	}
}

// ModeOfCategory is the mode a GameVariantCategory names; false for a container category
// (None 0, Forge 2, Fiesta 9, Prototype 27, ...) that does not name the mode script.
func ModeOfCategory(category int) (string, bool) {
	m, ok := categoryModes[category]
	return m, ok
}

// DeclareMode reads the mode from the match's category and the film's variant options.
func DeclareMode(category int, variantOptions []uint32) DeclaredMode {
	d := DeclaredMode{Category: category, VariantMode: ModeOfVariantOptions(variantOptions)}
	byCategory, named := categoryModes[category]
	switch {
	case named:
		d.Mode, d.Source = byCategory, DeclaredByCategory
		d.Conflict = d.VariantMode != "" && d.VariantMode != byCategory
	case d.VariantMode != "":
		d.Mode, d.Source = d.VariantMode, DeclaredByVariant
	default:
		d.Source = DeclaredByNothing
	}
	d.Family = FamilyOfMode(d.Mode)
	return d
}
