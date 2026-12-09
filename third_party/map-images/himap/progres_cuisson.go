// Package himap — progres_cuisson.go : the throttled progress callback of CollecteMaillageMonde,
// so a build can report sub-progress inside its geometry step without a call per triangle.
//
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

package himap

import (
	"sync"
	"time"
)

// seuilProgresCuisson : the minimum gap, as a fraction of the item total, between two reports —
// one item in a hundred, so the report stays discrete on a large map.
const seuilProgresCuisson = 0.01

// delaiProgresCuisson : the maximum gap, in wall time, between two reports (200 ms), so a build
// does not go quiet on a map whose single slow items take long.
const delaiProgresCuisson = 200 * time.Millisecond

// progresCuisson throttles the calls of an `OptionsCuisson.Progres` callback over a collection
// pass: the caller calls `avance` as each item finishes (never per triangle, always per
// instance or per material), and the callback is invoked at most often as whichever of the two
// bounds comes first — one item in a hundred (one in ten on a collection of fewer than a
// thousand items, so a small map still reports more than its last item) and 200 ms. `now` is
// injectable so a test can move the clock.
type progresCuisson struct {
	fn        func(fait, total int)
	mu        sync.Mutex
	total     int
	masque    int // the minimum gap, in items, between two reports
	fait      int // the running count of finished items (owned by avance, under the lock)
	dernier   int // the last `fait` already sent to the callback
	now       func() time.Time
	dernierAt time.Time
}

// nouveauProgresCuisson returns a throttler on `fn` over `total` items; a nil `fn` or a
// non-positive `total` returns nil (no calls at all: the no-report path is unchanged). A nil
// `now` is time.Now.
func nouveauProgresCuisson(fn func(fait, total int), total int, now func() time.Time) *progresCuisson {
	if fn == nil || total <= 0 {
		return nil
	}
	if now == nil {
		now = time.Now
	}
	masque := int(float64(total) * seuilProgresCuisson)
	if masque < 10 {
		masque = 10
	}
	return &progresCuisson{fn: fn, total: total, masque: masque, now: now}
}

// avance counts a finished item and calls the callback when the throttle allows it: since the
// last call, more than `masque` items or more than `delaiProgresCuisson`. The running count is
// owned here (the caller never computes it), and it is capped at `total`. The callback runs
// outside the lock on the copied values, so a slow report never blocks a concurrent avance.
func (p *progresCuisson) avance() {
	if p == nil {
		return
	}
	p.mu.Lock()
	p.fait++
	if p.fait > p.total {
		p.fait = p.total
	}
	if p.fait-p.dernier < p.masque && p.now().Sub(p.dernierAt) < delaiProgresCuisson {
		p.mu.Unlock()
		return
	}
	fait, total, at := p.fait, p.total, p.now()
	p.dernier = fait
	p.dernierAt = at
	p.mu.Unlock()
	p.fn(fait, total)
}
