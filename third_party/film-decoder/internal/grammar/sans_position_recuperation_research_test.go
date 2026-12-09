// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package grammar

// sans_position_recuperation_research_test.go — LOCAL-CHANGE (infinite-theater-3d, 2026-12-05): how many
// biped records WITHOUT position the frame walk reads, and how many sit in frames it did not read (only
// the bit scan behind it finds them). Instrument on the committed 000d5950 mini reel
// (internal/facts/killsource/testdata): it prints the counts and asserts only that the reel was read.

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/source"
)

const miniReelDir = "../facts/killsource/testdata/minibobine_000d5950"

// TestRecordsSansPositionHorsDeLaMarche prints, on the mini reel: the walk's records, its aims and
// vitals without position, its recovered records (i0 anchors behind the walk), the frames it did not
// prove, and the aims the bit scan finds behind it (position-less records in unproven frames).
func TestRecordsSansPositionHorsDeLaMarche(t *testing.T) {
	film, err := source.LoadDir(miniReelDir, nil)
	if err != nil {
		t.Fatalf("mini reel: %v", err)
	}
	fc := NewFilmContextForMap(film, nil, nil)
	lu, err := fc.lecturesBipedes()
	if err != nil {
		t.Fatalf("walk: %v", err)
	}
	nonProuvees := 0
	for _, tr := range lu.trames {
		if tr.prouveeDes == rienDeProuve {
			nonProuvees++
		}
	}
	marche := len(lu.visees)
	aims, err := ScanBipedAimOnly(fc)
	if err != nil {
		t.Fatalf("aims: %v", err)
	}
	recSansI0 := 0
	for _, r := range lu.records {
		if r.Recupere && r.masque&1 == 0 {
			recSansI0++
		}
	}
	t.Logf("examined %d, recovered %d (of which without i0 %d), records for the eight readers %d",
		lu.examines, lu.recuperes, recSansI0, len(lu.records))
	t.Logf("frames %d, unproven %d; walk aims without i0 %d, bit-scan aims behind the walk %d; vitals without i0: walk %d, all %d",
		len(lu.trames), nonProuvees, marche, len(aims)-marche, len(lu.vitales), len(ScanBipedVitalsOnly(fc)))
	var vel, velX, fwd, roll, ang, body, sh, f66, yaw, aimB, flag1 int
	for _, v := range ScanBipedVitalsOnly(fc) {
		for _, c := range []struct {
			on bool
			n  *int
		}{{v.HasVel, &vel}, {v.HasVelExact, &velX}, {v.HasAim, &fwd}, {v.HasRoll, &roll}, {v.HasAngVel, &ang},
			{v.HasBody, &body}, {v.HasShield, &sh}, {v.HasShield && v.Shield.F66, &f66}, {v.HasYaw, &yaw},
			{v.HasAimB, &aimB}, {v.AimFlag1, &flag1}} {
			if c.on {
				*c.n++
			}
		}
	}
	t.Logf("kept without i0: i1 %d (raw %d), i2 forward %d roll %d, i3 %d, i4 %d, i5 %d (recharging %d), "+
		"i21 %d (second vector %d, flag1 %d)", vel, velX, fwd, roll, ang, body, sh, f66, yaw, aimB, flag1)
	for id := range lu.composantsAvecI0 {
		if a, s := lu.composantsAvecI0[id], lu.composantsSansI0[id]; a+s > 0 {
			t.Logf("walk i%d: with i0 %d, without i0 %d", id, a, s)
		}
	}
	if lu.examines == 0 || len(lu.trames) == 0 {
		t.Fatal("the walk read nothing on the mini reel")
	}
}
