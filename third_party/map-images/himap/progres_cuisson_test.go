// Package himap — progres_cuisson_test.go : le throteleur de progression de la collecte de
// maillage monde (progres_cuisson.go).
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

package himap

import (
	"testing"
	"time"
)

// TestProgresCuissonSeuil — on a collection of 10 000 items with a frozen clock (so only the
// 1% item bound can fire), 10 000 avance() calls end with a reported count >= 9 900, the
// reported counts are strictly increasing and stay within [1, total], and a nil callback or a
// zero total produces no calls at all (the no-report path).
func TestProgresCuissonSeuil(t *testing.T) {
	now := time.Now() // frozen: the 200 ms bound never fires, only the 1% one
	var faits []int
	progres := nouveauProgresCuisson(func(fait, total int) { faits = append(faits, fait) }, 10000, func() time.Time { return now })
	for i := 0; i < 10000; i++ {
		progres.avance()
	}
	if len(faits) == 0 {
		t.Fatal("no callback at all")
	}
	for i, f := range faits {
		if i > 0 && f <= faits[i-1] {
			t.Fatalf("reported counts not strictly increasing at %d: %v", i, faits)
		}
		if f < 1 || f > 10000 {
			t.Fatalf("count out of [1, 10 000]: %v", faits)
		}
	}
	if faits[0] != 1 {
		t.Fatalf("first call at %v, want 1", faits[0])
	}
	if faits[len(faits)-1] < 9900 {
		t.Fatalf("last reported count %v, want >= 9900 (the throttle must keep up with the work)", faits[len(faits)-1])
	}
	// A nil callback and a zero total build a nil throttler: no calls, no panic.
	if p := nouveauProgresCuisson(func(fait, total int) { faits = append(faits, fait) }, 0, nil); p != nil {
		t.Fatal("a zero total must build no throttler")
	}
	if p := nouveauProgresCuisson(nil, 100, nil); p != nil {
		t.Fatal("a nil callback must build no throttler")
	}
}

// TestProgresCuissonSeuilFroid — the same on a SMALL collection (total 50, a mask of 10) with
// a frozen clock: 50 avance() calls must end with a reported count >= 41 (a mask of 10 items
// over 50), the counts strictly increasing. This is the case a caller-computed `fait` got
// wrong (a tick that advances only when the delay bound fires).
func TestProgresCuissonSeuilFroid(t *testing.T) {
	now := time.Now() // frozen
	var faits []int
	progres := nouveauProgresCuisson(func(fait, total int) { faits = append(faits, fait) }, 50, func() time.Time { return now })
	for i := 0; i < 50; i++ {
		progres.avance()
	}
	for i, f := range faits {
		if i > 0 && f <= faits[i-1] {
			t.Fatalf("reported counts not strictly increasing at %d: %v", i, faits)
		}
	}
	if faits[len(faits)-1] < 41 {
		t.Fatalf("last reported count %v, want >= 41", faits[len(faits)-1])
	}
}

// TestProgresCuissonDelai — on a small collection (a mask of 10 items), the 200 ms bound
// fires when the clock moves: one avance per 200 ms is reported, avancements inside the bound
// are not, and the clock is the injected one (time.Now is never called).
func TestProgresCuissonDelai(t *testing.T) {
	now := time.Now()
	var faits []int
	progres := nouveauProgresCuisson(func(fait, total int) { faits = append(faits, fait) }, 50, func() time.Time { return now })
	progres.avance()
	if len(faits) != 1 || faits[0] != 1 {
		t.Fatalf("first avance not reported: %v", faits)
	}
	// 9 more avancements inside the bound: nothing reported (the mask is 10).
	for i := 0; i < 9; i++ {
		progres.avance()
	}
	if len(faits) != 1 {
		t.Fatalf("avancements inside the 200 ms bound were reported: %v", faits)
	}
	// 200 ms later, the next advancement is reported.
	now = now.Add(200 * time.Millisecond)
	progres.avance()
	if len(faits) != 2 || faits[1] != 11 {
		t.Fatalf("200 ms did not report the current count: %v", faits)
	}
	// A burst inside the bound after that is not reported either.
	for i := 0; i < 5; i++ {
		progres.avance()
	}
	if len(faits) != 2 {
		t.Fatalf("avancements inside the bound after a report were reported: %v", faits)
	}
	// And 200 ms later the next one reports the true running count (17), not one past the last.
	now = now.Add(200 * time.Millisecond)
	progres.avance()
	if len(faits) != 3 || faits[2] != 17 {
		t.Fatalf("the report after the delay must carry the running count: %v", faits)
	}
}

// TestProgresCuissonTotal — the running count is capped at the total: more avances than items
// never report a count past the total, and the reported counts stay strictly increasing. (A
// count that has reached the cap stops being re-reported by the throttle; the final 1.0 is
// the runner's on success, not the build's.)
func TestProgresCuissonTotal(t *testing.T) {
	now := time.Now()
	var faits []int
	progres := nouveauProgresCuisson(func(fait, total int) { faits = append(faits, fait) }, 100, func() time.Time { return now })
	for i := 0; i < 250; i++ {
		progres.avance()
	}
	for i, f := range faits {
		if i > 0 && f <= faits[i-1] {
			t.Fatalf("reported counts not strictly increasing at %d: %v", i, faits)
		}
		if f > 100 {
			t.Fatalf("count past the total: %v", faits)
		}
	}
}
