// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package build

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/JGtm/halo-infinite-film-decoder/replay"
)

// TestObjectiveFamilyOfDeclaredMode: every zone mode (Strongholds, Total Control, Land Grab)
// names the zone family, so its statborg zone_captures/zone_secures reach the zone layer. The
// carrier gates have no zone flag: reading the family from them alone left every Strongholds
// film without zoneStates (coverage.zones captures 0 on all five stored films, 2026-12-05).
func TestObjectiveFamilyOfDeclaredMode(t *testing.T) {
	cases := []struct {
		mode string
		want string
	}{
		{"strongholds", decfilm.ObjectiveTypeZone},
		{"total_control", decfilm.ObjectiveTypeZone},
		{"land_grab", decfilm.ObjectiveTypeZone},
		{"ctf", decfilm.ObjectiveTypeFlag},
		{"oddball", decfilm.ObjectiveTypeSkull},
		{"assault", decfilm.ObjectiveTypeBomb},
		{"koth", ""}, // no named hill table: the hill layer reads its designator, not the statborg
		{"vip", ""},  // the crown reads its own entry, unchanged
		{"slayer", ""},
	}
	for _, c := range cases {
		m := decfilm.DeclaredMode{Mode: c.mode, Family: familyOfMode(c.mode)}
		if got := objectiveFamily(m, replay.GardesDuMode(m)); got != c.want {
			t.Errorf("%s: family %q, want %q", c.mode, got, c.want)
		}
	}
}

// familyOfMode mirrors objectives.FamilyOfMode (internal to the decoder) for the test table.
func familyOfMode(mode string) string {
	switch mode {
	case "ctf":
		return decfilm.ObjectiveTypeFlag
	case "oddball":
		return decfilm.ObjectiveTypeSkull
	case "koth":
		return decfilm.ObjectiveTypeHill
	case "strongholds", "total_control", "land_grab":
		return decfilm.ObjectiveTypeZone
	case "assault":
		return decfilm.ObjectiveTypeBomb
	case "vip":
		return decfilm.ObjectiveTypeVip
	default:
		return ""
	}
}
