// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
//go:build gamefiles

package weaponicons

import (
	"context"
	"testing"
)

// TestPadItemNamesFromGame: the pad item short names read from the game's string tables give
// the texts libtool text prints for them (Library d5c0100e, 2026-12-03).
func TestPadItemNamesFromGame(t *testing.T) {
	ix := buildIndex("")
	got, err := readPadItemNames(context.Background(), ix)
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]string{"active_camo": "Active Camo", "overshield": "Overshield", "quantum": "Quantum Translocator", "evade": "Thruster", "knockback": "Repulsor"} {
		if got[name] != want {
			t.Errorf("%s = %q, want %q", name, got[name], want)
		}
	}
}
