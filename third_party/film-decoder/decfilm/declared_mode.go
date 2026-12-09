// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package decfilm

// declared_mode.go — LOCAL-CHANGE (infinite-theater-3d, nit-hud): the mode a match declares,
// read from its GameVariantCategory and its film's own game variant (chunk 0). See
// internal/facts/objectives/declared_mode.go for the rule.

import (
	"github.com/JGtm/halo-infinite-film-decoder/internal/facts/objectives"
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/internal/profile"
)

type DeclaredMode = objectives.DeclaredMode

// DotationDeDepart is the variant's starting loadout (InfosDeMatch.Dotation).
type DotationDeDepart = profile.DotationDeDepart

const ObjectiveTypeVip = objectives.ObjectiveTypeVip

// The canonical declared modes (DeclaredMode.Mode).
const (
	ModeSlayer       = objectives.ModeSlayer
	ModeCTF          = objectives.ModeCTF
	ModeOddball      = objectives.ModeOddball
	ModeKOTH         = objectives.ModeKOTH
	ModeStrongholds  = objectives.ModeStrongholds
	ModeTotalControl = objectives.ModeTotalControl
	ModeLandGrab     = objectives.ModeLandGrab
	ModeAssault      = objectives.ModeAssault
	ModeExtraction   = objectives.ModeExtraction
	ModeVIP          = objectives.ModeVIP
	ModeStockpile    = objectives.ModeStockpile
	ModeInfection    = objectives.ModeInfection
	ModeElimination  = objectives.ModeElimination
	ModeFirefight    = objectives.ModeFirefight
	ModeOther        = objectives.ModeOther
)

// ModeOfCategory is the mode a GameVariantCategory names; false for a container category.
func ModeOfCategory(category int) (string, bool) { return objectives.ModeOfCategory(category) }

// DeclaredModeOf reads the mode a match declares: its GameVariantCategory (0 when the match
// stats are absent) and the option set of its film's game variant (chunk_00). A chunk 0 that
// does not read leaves the category alone to decide.
func DeclaredModeOf(category int, chunk0 []byte) DeclaredMode {
	return objectives.DeclareMode(category, VariantOptionHashes(chunk0))
}

// VariantOptionHashes are the hashed option names of the film's game variant, in film order;
// nil when chunk 0 does not read or carries no variant.
func VariantOptionHashes(chunk0 []byte) []uint32 {
	info, ok := DeclaredMatchInfo(chunk0)
	if !ok {
		return nil
	}
	out := make([]uint32, 0, len(info.Options))
	for _, o := range info.Options {
		out = append(out, o.Hachage)
	}
	return out
}

// DeclaredMatchInfo is what the film's own game variant declares (score to win, round time
// limit, overtime, starting loadout, options); false when chunk 0 does not read or carries no
// variant.
func DeclaredMatchInfo(chunk0 []byte) (InfosDeMatch, bool) {
	if len(chunk0) == 0 {
		return InfosDeMatch{}, false
	}
	id, err := grammar.ReadFilmIdentity(chunk0)
	if err != nil || !id.InfosDeMatch.VarianteLue {
		return InfosDeMatch{}, false
	}
	return id.InfosDeMatch, true
}
