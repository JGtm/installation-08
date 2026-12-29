// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// setup_time.go — the Getting ready screen's clock: how much of setup's time is behind it, and how
// long the rest takes on this PC.

import (
	"math"
	"time"
)

const (
	// setupPrior is how many times longer than the reference (setupStep.share) a PC is taken to need until
	// its own steps tell, and setupPriorShare the seconds of the reference that guess counts for.
	setupPrior      = 2.0
	setupPriorShare = 5.0
	// setupLook is the longest time between two looks that counts as work, in seconds: a PC that slept in
	// between was not at work.
	setupLook = 5.0
	// setupSettle is how long a new estimate takes to replace the one told, in seconds, so that the time
	// to go never jumps.
	setupSettle = 4.0
)

// setupClock tells setup's time. Its owner's lock guards it (setupTracker).
type setupClock struct {
	last   time.Time // the last look, zero while nothing runs
	worked float64   // the seconds setup has been at work
	left   float64   // the seconds to go, as told last
	told   bool
}

// look reads the steps: each one's expected time on this PC goes into the step, and it returns the part
// of the time that is behind (0 to 1) and the seconds to go. A step that was ready before setup
// (skipped) takes no time and has no part in either.
func (c *setupClock) look(now time.Time, running bool, steps []setupStep) (overall, left float64) {
	since := 0.0
	if running && !c.last.IsZero() {
		since = min(max(now.Sub(c.last).Seconds(), 0), setupLook)
	}
	c.worked += since
	c.last = time.Time{}
	if running {
		c.last = now
	}
	var all, done, todo float64
	for _, s := range steps {
		if s.Skipped {
			continue
		}
		all += s.share
		done += s.share * s.Progress
		if s.State != "failed" {
			todo += s.share * (1 - s.Progress)
		}
	}
	pace := (setupPrior*setupPriorShare + c.worked) / (setupPriorShare + done)
	for i := range steps {
		steps[i].Expected = pace * steps[i].share
	}
	want := pace * todo
	if !c.told {
		c.told, c.left = true, want
	}
	c.left = max(c.left-since, 0)
	c.left += (want - c.left) * (1 - math.Exp(-since/setupSettle))
	if all == 0 {
		return 1, 0
	}
	return done / all, c.left
}
