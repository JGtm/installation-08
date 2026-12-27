// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"math"
	"sync/atomic"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

// TestSetupClock runs setup on PCs of other paces than the reference: the bar moves with the time that
// went by, the time to go never jumps, and halfway through it is near the truth.
func TestSetupClock(t *testing.T) {
	for _, pace := range []float64{1, 2, 5} {
		steps := setupSteps()
		var all float64
		for i := range steps {
			if steps[i].Key == "ranks" {
				steps[i].skip()
				continue
			}
			all += steps[i].share
		}
		var c setupClock
		now := time.Unix(0, 0)
		total := pace * all
		lastBar, lastLeft := 0.0, math.Inf(1)
		for at := 0.0; at <= total; at++ {
			behind := at / pace // of the reference's seconds
			for i := range steps {
				s := &steps[i]
				if s.Skipped || s.share == 0 {
					continue
				}
				s.Progress = min(max(behind/s.share, 0), 1)
				behind -= s.share
			}
			bar, left := c.look(now.Add(time.Duration(at*float64(time.Second))), true, steps)
			if want := at / total; math.Abs(bar-want) > 1e-6 || bar < lastBar {
				t.Fatalf("pace %g at %g s: bar %.3f after %.3f, want %.3f", pace, at, bar, lastBar, want)
			}
			if left > lastLeft+5 {
				t.Fatalf("pace %g at %g s: %.0f s to go after %.0f", pace, at, left, lastLeft)
			}
			if truth := total - at; at > total/2 && math.Abs(left-truth) > 0.15*total {
				t.Fatalf("pace %g at %g s: %.0f s to go, really %.0f", pace, at, left, truth)
			}
			lastBar, lastLeft = bar, left
		}
		if lastLeft > 4 {
			t.Errorf("pace %g: %.1f s to go at the end", pace, lastLeft)
		}
	}
}

// TestSetupClockAsleep: the time between two looks counts as work up to setupLook, a pause not at all.
func TestSetupClockAsleep(t *testing.T) {
	steps := setupSteps()
	var c setupClock
	now := time.Unix(0, 0)
	c.look(now, true, steps)
	c.look(now.Add(time.Hour), true, steps)
	if c.worked != setupLook {
		t.Errorf("an hour asleep: %g s of work, want %g", c.worked, setupLook)
	}
	c.look(now.Add(2*time.Hour), false, steps)
	c.look(now.Add(3*time.Hour), true, steps)
	if c.worked != setupLook {
		t.Errorf("a pause: %g s of work, want %g", c.worked, setupLook)
	}
	for i := range steps {
		steps[i].skip()
	}
	if bar, left := c.look(now, false, steps); bar != 1 || left != 0 {
		t.Errorf("nothing to do: bar %g, %g s to go", bar, left)
	}
}

// TestSetupTellsTheStage: the running step tells what its build is at, and a step that began and ended
// between two looks has its build's time.
func TestSetupTellsTheStage(t *testing.T) {
	root := meshTestStore(t)
	step := make(chan struct{})
	var done atomic.Bool
	ready := func(k string) bool { return k != meshjobs.JobWeaponIcons || done.Load() }
	jobs, err := meshjobs.New(func(ctx context.Context, _, _, _ string) (meshjobs.BuildResult, error) {
		meshjobs.Counted(ctx, "Game files", 4)(1)
		step <- struct{}{}
		<-step
		done.Store(true)
		return meshjobs.BuildResult{}, nil
	}, "", ready)
	if err != nil {
		t.Fatal(err)
	}
	jobs.SetOutdated(func(k string) bool { return !ready(k) })
	h := serverHandlers{root: root, jobs: jobs, coatingsSetup: &coatingsSetupJob{}}
	h.setup = newSetupTracker(root.Dir())
	jobs.Enqueue(meshjobs.JobWeaponIcons)
	h.setup.startWith(h, "", true, ready)
	jobs.Start()
	defer jobs.Stop(time.Second)
	<-step
	state := h.setup.update(h)
	if s := setupStepOf(state, "icons"); s.State != "running" || s.Detail != "Game files 1/4" || s.Progress != 0.25 {
		t.Errorf("running: %+v", s)
	}
	if s := setupStepOf(state, "hud"); !s.Skipped || s.State != "done" {
		t.Errorf("ready before: %+v", s)
	}
	if state.Overall <= 0 || state.Overall >= 1 || state.Left <= 0 {
		t.Errorf("overall %g, left %g", state.Overall, state.Left)
	}
	time.Sleep(20 * time.Millisecond)
	step <- struct{}{}
	for deadline := time.Now().Add(3 * time.Second); setupStepOf(state, "icons").State != "done" && time.Now().Before(deadline); time.Sleep(time.Millisecond) {
		state = h.setup.update(h)
	}
	if s := setupStepOf(state, "icons"); s.State != "done" || s.Detail != "" || s.Seconds < 0.02 || s.Seconds > 3 {
		t.Errorf("done: %+v", s)
	}
}
