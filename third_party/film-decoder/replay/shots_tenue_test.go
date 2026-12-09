// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package replay

// LOCAL-CHANGE (infinite-theater-3d): the held-position rule of slotTrack.posee.

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

// stillAt is a position sample carrying its quanta, as the film writes them.
func stillAt(slot uint32, tUS uint64, q [3]uint32) grammar.BipedPosition {
	p := posAt(slot, tUS, 19.5, 10, 0)
	p.Q = q
	return p
}

// TestBuildShots_StillShooterHoldsPosition: the 2b58d3c0 case. A player standing still writes no
// position record; the Shock Rifle shot falls 134 ms from the nearest sample, between two samples
// with the same quanta. It is placed on that held position, by its unit.
func TestBuildShots_StillShooterHoldsPosition(t *testing.T) {
	q := [3]uint32{98590, 132097, 16529}
	pos := []grammar.BipedPosition{stillAt(512, 1_000_000, q), stillAt(512, 1_300_000, q)}
	e := fireAt(1_134_000, 0, 0)
	e.Unit = grammar.UnitRef{Present: true, Slot: 512, Gen: 1}
	shots, _, cov := buildShots(pos, []grammar.FireEvent{e}, grilleDeTest,
		occupantsPlats(map[uint32]int{512: 0}), nouveauViseur(pos, nil, nil))
	if !cov.Balanced() || len(shots) != 1 {
		t.Fatalf("shots = %d, coverage %+v; want 1 attached", len(shots), cov)
	}
	if shots[0].Slot != 512 || shots[0].X != 19.5 || shots[0].Y != 10 {
		t.Errorf("shot = %+v, want slot 512 at the held position (19.5, 10)", shots[0])
	}
}

// TestBuildShots_MovingShooterStaysOutOfWindow: past the tolerance, samples that differ do not
// hold a position; the shot stays out, as before.
func TestBuildShots_MovingShooterStaysOutOfWindow(t *testing.T) {
	pos := []grammar.BipedPosition{
		stillAt(512, 1_000_000, [3]uint32{1, 2, 3}),
		stillAt(512, 1_300_000, [3]uint32{1, 2, 4}),
	}
	e := fireAt(1_134_000, 0, 0)
	e.Unit = grammar.UnitRef{Present: true, Slot: 512, Gen: 1}
	shots, _, cov := buildShots(pos, []grammar.FireEvent{e}, grilleDeTest,
		occupantsPlats(map[uint32]int{512: 0}), nouveauViseur(pos, nil, nil))
	if len(shots) != 0 || !cov.Balanced() {
		t.Fatalf("shots = %d, coverage %+v; want none, balanced", len(shots), cov)
	}
}
