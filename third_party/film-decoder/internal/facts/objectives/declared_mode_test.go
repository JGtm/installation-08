// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package objectives

// LOCAL-CHANGE (infinite-theater-3d, nit-hud): the declared mode, from real films' facts.

import "testing"

// The option lists below are the cached films' chunk_00 variant options, verbatim.
var (
	optsBigTeamCTF = []uint32{0x203d64f6, 0x2b16b76f, 0x335e1c17, 0x39a2a695, 0x486738e0, 0x5593370e,
		0x57ca980e, 0x6d597d79, 0x80a98a8f, 0x85030c58, 0xcd284eea, 0xdf247dd7, 0xe6f47bc1, 0xf0623736}
	optsHuskyRaid = append([]uint32{0x8d9d0ac5}, optsBigTeamCTF...)
	optsOddball   = []uint32{0x1c43311a, 0xd53749a6, 0xe5463b68, 0xf216b08a, 0xf37e4ee6}
	optsSlayer    = []uint32{0x12e5cc5c, 0x185f4770, 0x2edd6f0a, 0x4c4efbf5, 0x4eec1dcb, 0x67e1535a,
		0x7c1360a2, 0x8056d833, 0x8d9d0ac5, 0xe35ebfea}
)

func TestDeclareModeFromRealFilms(t *testing.T) {
	cases := []struct {
		name     string
		category int
		opts     []uint32
		mode     string
		family   string
		source   string
		conflict bool
	}{
		// f4a81842 (Oasis, "CTF:BTB"): the film no capture burst reads; the category says CTF.
		{"oasis f4a81842", 15, optsBigTeamCTF, ModeCTF, ObjectiveTypeFlag, DeclaredByCategory, false},
		// 05dfe4e9 ("Husky Raid:CTF"): category Fiesta (9), a container; the variant is CTF.
		{"husky raid 05dfe4e9", 9, optsHuskyRaid, ModeCTF, ObjectiveTypeFlag, DeclaredByVariant, false},
		// A film without match stats: the variant alone.
		{"ctf film without stats", 0, optsBigTeamCTF, ModeCTF, ObjectiveTypeFlag, DeclaredByVariant, false},
		{"oddball 7d798138", 18, optsOddball, ModeOddball, ObjectiveTypeSkull, DeclaredByCategory, false},
		{"slayer 050536ca", 6, optsSlayer, ModeSlayer, "", DeclaredByCategory, false},
		{"koth by category", 12, nil, ModeKOTH, ObjectiveTypeHill, DeclaredByCategory, false},
		{"vip by category", 23, nil, ModeVIP, ObjectiveTypeVip, DeclaredByCategory, false},
		{"nothing declared", 0, nil, "", "", DeclaredByNothing, false},
		// A table error must show, never pass silently.
		{"category and variant disagree", 18, optsBigTeamCTF, ModeOddball, ObjectiveTypeSkull, DeclaredByCategory, true},
	}
	for _, c := range cases {
		d := DeclareMode(c.category, c.opts)
		if d.Mode != c.mode || d.Family != c.family || d.Source != c.source || d.Conflict != c.conflict {
			t.Errorf("%s: got %+v, want mode %q family %q source %q conflict %v", c.name, d, c.mode, c.family, c.source, c.conflict)
		}
	}
}

func TestVariantOptionSetsAreDisjoint(t *testing.T) {
	seen := map[uint32]string{}
	for _, s := range variantOptionSets {
		for _, h := range s.set {
			if m, ok := seen[h]; ok {
				t.Errorf("option %08x is in both %s and %s", h, m, s.mode)
			}
			seen[h] = s.mode
		}
	}
}
