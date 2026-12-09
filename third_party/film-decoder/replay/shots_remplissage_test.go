// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package replay

// LOCAL-CHANGE (infinite-theater-3d, nit-shots): every fire record is a shot (shots_remplissage.go).

import (
	"context"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

// tirsDuPipeline runs the three placements of the build, in the build's order: the foot gate
// (buildShots), the vehicle gate (attachVehicleShots), the fill (remplirLesTirs).
func tirsDuPipeline(t *testing.T, pos []grammar.BipedPosition, events []grammar.FireEvent,
	occ occupantsDesSlots, vies []lifeSpan,
) *ReplayDocument {
	t.Helper()
	viseur := nouveauViseur(pos, nil, nil)
	shots, orphelins, cov := buildShots(pos, events, grilleDeTest, occ, viseur)
	cov.Attached = len(shots)
	doc := &ReplayDocument{Shots: shots, Coverage: &Coverage{Shots: cov, Verdict: map[string]string{}}}
	for slot := range indexBySlot(pos) {
		doc.Tracks = append(doc.Tracks, Track{Slot: slot})
	}
	restants := attachVehicleShots(context.Background(), doc, orphelinsDesTirs{tirs: orphelins, viseur: viseur},
		IdentityRegistry{}, grilleDeTest)
	remplirLesTirs(context.Background(), doc, restants, remplissage{
		tracks: indexBySlot(pos), occ: occ, vies: vies,
		pose: poseurDeTirs{origin: grilleDeTest.origin, step: grilleDeTest.step, viseur: viseur},
	})
	return doc
}

// exigerAucunePerte is the invariant: every fire record is a published shot, and every shot has a
// counted position source. It fails on any drop.
func exigerAucunePerte(t *testing.T, doc *ReplayDocument, events int) {
	t.Helper()
	c := doc.Coverage.Shots
	if len(doc.Shots) != events || c.Available != events || c.Attached != events {
		t.Fatalf("published %d, available %d, attached %d: want %d each (no shot may be dropped)",
			len(doc.Shots), c.Available, c.Attached, events)
	}
	if c.NoSlot != 0 || c.Ambiguous != 0 || c.OutOfWindow != 0 || c.Unpublished != 0 || !c.Balanced() {
		t.Errorf("rejection counters left: %+v", c)
	}
	if c.Position == nil || c.Position.Total() != events {
		t.Errorf("position sources %+v do not sum to %d", c.Position, events)
	}
	if doc.Coverage.Verdict["shots"] != VerdictNominal {
		t.Errorf("verdict = %q", doc.Coverage.Verdict["shots"])
	}
}

// quantifie gives a sample the quanta of its position (one per centimeter), as the film writes them:
// two samples at different places never carry the same quanta.
func quantifie(p grammar.BipedPosition) grammar.BipedPosition {
	p.Q = [3]uint32{uint32(int32(p.X*100) + 1<<12), uint32(int32(p.Y*100) + 1<<12), 0} //nolint:gosec // test
	return p
}

func avecQuanta(p grammar.BipedPosition, q [3]uint32) grammar.BipedPosition {
	p.Q = q
	return p
}

// TestAucunTirPerdu_TireurImmobile: 2b58d3c0 (Recharge), the Shock Rifle shot 134 ms from slot 512's
// nearest sample, between two samples with the same quanta: held.
func TestAucunTirPerdu_TireurImmobile(t *testing.T) {
	q := [3]uint32{98590, 132097, 16529}
	pos := []grammar.BipedPosition{stillAt(512, 1_000_000, q), stillAt(512, 1_300_000, q)}
	e := fireAt(1_134_000, 0, 0)
	doc := tirsDuPipeline(t, pos, []grammar.FireEvent{e}, occupantsPlats(map[uint32]int{512: 0}), nil)
	exigerAucunePerte(t, doc, 1)
	if s := doc.Shots[0]; s.Slot != 512 || s.X != 19.5 || s.Y != 10 || s.Pos != SourceTenue {
		t.Errorf("shot = %+v, want held at (19.5, 10) on 512", s)
	}
}

// TestAucunTirPerdu_TireurLent: ec3a25f8, slot 526, a shot at frame 2748 + 8 ms (33 ms grid) while
// the player crept 7 cm in half a second: its samples are at frames 2741 (-5.36, 30.03) and 2756
// (-5.29, 30.06), 239 and 256 ms away, and differ. It was dropped (`outOfWindow`); it is
// interpolated, and lands where the decoded document put it (-5.33, 30.04).
func TestAucunTirPerdu_TireurLent(t *testing.T) {
	pos := []grammar.BipedPosition{
		avecQuanta(posAt(526, 1_000_000, -5.36, 30.03, 90), [3]uint32{1, 2, 3}),
		avecQuanta(posAt(526, 1_495_000, -5.29, 30.06, 90), [3]uint32{2, 2, 3}),
	}
	e := fireAt(1_239_000, 4, 90)
	doc := tirsDuPipeline(t, pos, []grammar.FireEvent{e}, occupantsPlats(map[uint32]int{526: 4}),
		[]lifeSpan{{slot: 526, from: 1_000_000, to: 1_495_000}})
	exigerAucunePerte(t, doc, 1)
	if s := doc.Shots[0]; s.Slot != 526 || s.X != -5.33 || s.Y != 30.04 || s.Pos != SourceInterpolee {
		t.Errorf("shot = %+v, want interp at (-5.33, 30.04) on 526", s)
	}
}

// TestAucunTirPerdu_AuTraversDUneReapparition: slot 512's life ends in a death at 2.0 s (at the far
// end of the map), the same player reappears on slot 513 at 9.0 s; he fires at 8.5 s, before his new
// body's first sample. The shot goes on the new body's first sample, never interpolated across the
// death (which would put it halfway across the map).
func TestAucunTirPerdu_AuTraversDUneReapparition(t *testing.T) {
	pos := []grammar.BipedPosition{
		quantifie(posAt(512, 1_500_000, -40, -40, 0)), quantifie(posAt(512, 2_000_000, -41, -40, 0)),
		quantifie(posAt(513, 9_000_000, 15.51, 43.22, 0)), quantifie(posAt(513, 9_500_000, 15.6, 43.2, 0)),
	}
	vies := []lifeSpan{
		{slot: 512, from: 1_500_000, to: 2_000_000, cause: CauseVieMort},
		{slot: 513, from: 9_000_000, to: 9_500_000, cause: CauseVieFinFilm},
	}
	e := fireAt(8_500_000, 0, 0)
	doc := tirsDuPipeline(t, pos, []grammar.FireEvent{e}, occupantsPlats(map[uint32]int{512: 0, 513: 0}), vies)
	exigerAucunePerte(t, doc, 1)
	if s := doc.Shots[0]; s.Slot != 513 || s.X != 15.51 || s.Y != 43.22 || s.Pos != SourceVoisine {
		t.Errorf("shot = %+v, want the new body's first sample (15.51, 43.22) on 513", s)
	}
}

// TestAucunTirPerdu_RecycleSurLeMemeSlot: the same across a respawn on a RECYCLED slot: one track,
// two lives. The shot between them goes on the second life, not between the two.
func TestAucunTirPerdu_RecycleSurLeMemeSlot(t *testing.T) {
	pos := []grammar.BipedPosition{
		quantifie(posAt(512, 1_500_000, -40, -40, 0)), quantifie(posAt(512, 2_000_000, -41, -40, 0)),
		quantifie(posAt(512, 9_000_000, 15.51, 43.22, 0)), quantifie(posAt(512, 9_500_000, 15.6, 43.2, 0)),
	}
	vies := []lifeSpan{
		{slot: 512, from: 1_500_000, to: 2_000_000, cause: CauseVieMort},
		{slot: 512, from: 9_000_000, to: 9_500_000, cause: CauseVieFinFilm},
	}
	e := fireAt(8_500_000, 0, 0)
	doc := tirsDuPipeline(t, pos, []grammar.FireEvent{e}, occupantsPlats(map[uint32]int{512: 0}), vies)
	exigerAucunePerte(t, doc, 1)
	if s := doc.Shots[0]; s.X != 15.51 || s.Y != 43.22 || s.Pos != SourceVoisine {
		t.Errorf("shot = %+v, want the second life's first sample (15.51, 43.22)", s)
	}
}

// TestAucunTirPerdu_ApresLaDerniereMort: the shooter's only life ended in a death and none follows:
// his last known position carries the shot.
func TestAucunTirPerdu_ApresLaDerniereMort(t *testing.T) {
	pos := []grammar.BipedPosition{quantifie(posAt(512, 1_500_000, -40, -40, 0)), quantifie(posAt(512, 2_000_000, -41, -40, 0))}
	vies := []lifeSpan{{slot: 512, from: 1_500_000, to: 2_000_000, cause: CauseVieMort}}
	e := fireAt(2_400_000, 0, 0)
	doc := tirsDuPipeline(t, pos, []grammar.FireEvent{e}, occupantsPlats(map[uint32]int{512: 0}), vies)
	exigerAucunePerte(t, doc, 1)
	if s := doc.Shots[0]; s.Slot != 512 || s.X != -41 || s.Pos != SourceDerniere {
		t.Errorf("shot = %+v, want the last known position (-41, -40)", s)
	}
}

// TestAucunTirPerdu_SansAucunEchantillon: no position at all (and no bridge): the shots keep their
// instant, weapon, record aim and the unit's slot, at 0, 0, marked `none`. They were all `noSlot`.
func TestAucunTirPerdu_SansAucunEchantillon(t *testing.T) {
	sansUnite := fireAt(1_200_000, 3, 90)
	avecUnite := fireAt(1_300_000, -1, 90)
	avecUnite.Unit = grammar.UnitRef{Present: true, Slot: 600, Gen: 1}
	doc := tirsDuPipeline(t, nil, []grammar.FireEvent{sansUnite, avecUnite}, occupantsDesSlots{}, nil)
	exigerAucunePerte(t, doc, 2)
	for i, wantSlot := range []uint32{0, 600} {
		s := doc.Shots[i]
		if s.Pos != SourceAucune || s.X != 0 || s.Y != 0 || s.Slot != wantSlot || s.Weapon == "" || s.H == 0 || s.T != 2+i {
			t.Errorf("shot %d = %+v, want none on slot %d with its weapon, aim and frame", i, s, wantSlot)
		}
	}
	if doc.Coverage.Shots.Position.NoTrack != 2 {
		t.Errorf("noTrack = %d, want 2", doc.Coverage.Shots.Position.NoTrack)
	}
}

// TestAucunTirPerdu_AvantLOrigine: a record before the document's origin lands on frame 0 (the
// unsigned difference wrapped around before).
func TestAucunTirPerdu_AvantLOrigine(t *testing.T) {
	pos := []grammar.BipedPosition{posAt(512, 1_000_000, 1, 1, 0), posAt(512, 1_100_000, 1, 1, 0)}
	e := fireAt(400_000, 0, 0)
	doc := tirsDuPipeline(t, pos, []grammar.FireEvent{e}, occupantsPlats(map[uint32]int{512: 0}), nil)
	exigerAucunePerte(t, doc, 1)
	if s := doc.Shots[0]; s.T != 0 || s.O != 0 || s.Pos != SourceVoisine {
		t.Errorf("shot = %+v, want frame 0 on the first sample", s)
	}
}
