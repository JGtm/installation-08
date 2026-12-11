package replay

// LOCAL-CHANGE (infinite-theater-3d, card-count): skull_carries_take_test.go — a skull carry
// starts at the ball weapon's take on the held-weapon channel when the film records one, and
// keeps the scoring-tick estimate (first tick minus a half tick) only when it records none.

import "testing"

// TestSkullTakeBeforeOnRecharge: the three pickups of one carrier on 512155b9 (Recharge Oddball,
// 440 to 462 s). Each take is 429 ms before the ledger's tick-estimated ballPickup; the take is
// found from the first tick, never borrowed across the carrier's previous train.
func TestSkullTakeBeforeOnRecharge(t *testing.T) {
	takes := []int{446127, 456489, 460746}
	// The first tick lies after the estimate (estimate = first tick - half tick); any first tick
	// within one closing gap after the take finds it.
	cases := []struct {
		firstTick, after, want int
	}{
		{446556 + 467, -1 << 31, 446127},
		{456918 + 467, 448305, 456489},
		{461175 + 467, 457842, 460746},
	}
	for _, c := range cases {
		got, ok := skullTakeBefore(takes, c.firstTick, c.after)
		if !ok || got != c.want {
			t.Errorf("take before first tick %d (after %d) = %d, %v; want %d", c.firstTick, c.after, got, ok, c.want)
		}
	}
	// A take at or before the carrier's previous train end is not this carry's pickup.
	if got, ok := skullTakeBefore(takes, 456918+467, 456489); ok {
		t.Errorf("take borrowed across the previous train: %d", got)
	}
	// A take more than one closing gap before the first tick belongs to another period.
	if got, ok := skullTakeBefore([]int{446127}, 446127+skullTickGapMS+1, -1<<31); ok {
		t.Errorf("take beyond the closing gap accepted: %d", got)
	}
}

// TestSkullCarriesStartAtTheTake: on the shared fixture (1 frame per ms), a carry whose carrier
// took the ball weapon starts at that take; one without a take keeps the half-tick estimate; the
// high bound never moves.
func TestSkullCarriesStartAtTheTake(t *testing.T) {
	recs, deaths := skullFixture()
	scan := skullTestScan(recs, deaths)
	scan.Takes = map[string][]int{
		// A: 571 starts the first train (first tick 1000); 3500 is inside the first train, so the
		// second train (first tick 9000, after the end at 4000) takes 8800.
		"A": {571, 3500, 8800},
		// B: 16000 is more than one closing gap before its first tick (20000): ignored.
		"B": {16000},
	}
	carries, _ := buildSkullCarries(scan, matchClock{origin: 0, step: 1000, frames: 100000}, presenceInconnue())
	if len(carries) != 4 {
		t.Fatalf("carries = %d, want 4", len(carries))
	}
	want := []struct {
		xuid   string
		t0, t1 int
	}{
		{"A", 571, 4000 + testHalfTickFrames},
		{"C", 5000 - testHalfTickFrames, 7000 + testHalfTickFrames},
		{"A", 8800, 10000 + testHalfTickFrames},
		{"B", 20000 - testHalfTickFrames, 22000 + testHalfTickFrames},
	}
	for i, w := range want {
		if carries[i].XUID != w.xuid || carries[i].T0 != w.t0 || carries[i].T1 != w.t1 {
			t.Errorf("carry %d = %+v, want {%s %d %d}", i, carries[i], w.xuid, w.t0, w.t1)
		}
	}
}
