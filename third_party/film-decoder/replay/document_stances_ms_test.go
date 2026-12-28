// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

// document_stances_ms_test.go (LOCAL-CHANGE infinite-theater-3d, sprint-ms) pins the millisecond
// bounds of sprint and clamber spans: the packet time of the read that changed the state, on the axis
// of `fullRate.t`; a bound no read dates stays nil. The reads are made by hand (stLecture, stEntrees:
// origin 0, one frame per second).

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// TestSprintSpanCarriesPacketMs: a sprint change inside a frame gets its packet time in ms, and the
// frames stay what they were.
func TestSprintSpanCarriesPacketMs(t *testing.T) {
	out, _ := buildStances(stEntrees(
		[]types.MovementStateRead{
			stLecture(7, types.MovementSprint, 2_345_678, true),
			stLecture(7, types.MovementSprint, 5_100_000, false),
		},
		[]Track{stTrack(7, 0, 20)},
	))
	if len(out) != 1 {
		t.Fatalf("spans = %d, want 1: %+v", len(out), out)
	}
	s := out[0]
	if s.Kind != types.MovementSprint || s.T0 != 2 || s.T1 != 5 {
		t.Fatalf("span = %+v, want sprint [2, 5]", s)
	}
	if s.Ms0 == nil || *s.Ms0 != 2345 || s.Ms1 == nil || *s.Ms1 != 5100 {
		t.Fatalf("ms bounds = %v, %v, want 2345, 5100", s.Ms0, s.Ms1)
	}
}

// TestClamberSpanCarriesPacketMs: clamber is read by the same packet path and gets the same stamps.
func TestClamberSpanCarriesPacketMs(t *testing.T) {
	out, _ := buildStances(stEntrees(
		[]types.MovementStateRead{
			stLecture(4, types.MovementClamber, 3_250_000, true),
			stLecture(4, types.MovementClamber, 3_900_000, false),
		},
		[]Track{stTrack(4, 0, 20)},
	))
	if len(out) != 1 || out[0].Ms0 == nil || *out[0].Ms0 != 3250 || out[0].Ms1 == nil || *out[0].Ms1 != 3900 {
		t.Fatalf("clamber = %+v, want ms 3250 to 3900", out)
	}
}

// TestSprintSpanClosedByLifeEndKeepsMs1Nil: a sprint no read ends closes at the life's end, a bound
// with no time: Ms1 stays nil, Ms0 is the read's.
func TestSprintSpanClosedByLifeEndKeepsMs1Nil(t *testing.T) {
	out, _ := buildStances(stEntrees(
		[]types.MovementStateRead{stLecture(3, types.MovementSprint, 1_500_000, true)},
		[]Track{stTrack(3, 0, 9)},
	))
	if len(out) != 1 || out[0].T1 != 9 {
		t.Fatalf("span = %+v, want an end at frame 9 (life end)", out)
	}
	if out[0].Ms0 == nil || *out[0].Ms0 != 1500 || out[0].Ms1 != nil {
		t.Fatalf("ms bounds = %v, %v, want 1500 and nil", out[0].Ms0, out[0].Ms1)
	}
}

// TestSprintSpanClampedToLifeKeepsMs0Nil: a sprint that began before the published life starts at the
// life's first frame, a bound the read did not date: Ms0 stays nil, Ms1 is the read's.
func TestSprintSpanClampedToLifeKeepsMs0Nil(t *testing.T) {
	out, _ := buildStances(stEntrees(
		[]types.MovementStateRead{
			stLecture(6, types.MovementSprint, 1_000_000, true),
			stLecture(6, types.MovementSprint, 5_700_000, false),
		},
		[]Track{stTrack(6, 3, 20)},
	))
	if len(out) != 1 || out[0].T0 != 3 || out[0].T1 != 5 {
		t.Fatalf("span = %+v, want sprint [3, 5] (clamped to the life)", out)
	}
	if out[0].Ms0 != nil || out[0].Ms1 == nil || *out[0].Ms1 != 5700 {
		t.Fatalf("ms bounds = %v, %v, want nil and 5700", out[0].Ms0, out[0].Ms1)
	}
}

// TestCrouchSpanFromReadsStaysFrameOnly: crouch read in the movement states keeps no ms bounds, since
// the control view's postures are told apart by them (build_postures.go).
func TestCrouchSpanFromReadsStaysFrameOnly(t *testing.T) {
	out, _ := buildStances(stEntrees(
		[]types.MovementStateRead{
			stLecture(7, types.MovementCrouch, 2_345_678, true),
			stLecture(7, types.MovementCrouch, 5_100_000, false),
		},
		[]Track{stTrack(7, 0, 20)},
	))
	if len(out) != 1 || out[0].Ms0 != nil || out[0].Ms1 != nil {
		t.Fatalf("crouch = %+v, want no ms bounds", out)
	}
}
