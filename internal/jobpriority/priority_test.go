// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package jobpriority

import (
	"runtime"
	"testing"
)

func TestBusyIdleTransitions(t *testing.T) {
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(HalfCores() + 1))
	previous := runtime.GOMAXPROCS(0)
	var calls []bool
	c := controller{setPriority: func(lower bool) error { calls = append(calls, lower); return nil }}
	first := c.begin()
	if got := runtime.GOMAXPROCS(0); got != HalfCores() {
		t.Fatalf("busy GOMAXPROCS = %d, want %d", got, HalfCores())
	}
	second := c.begin()
	first()
	if len(calls) != 1 || !calls[0] {
		t.Fatalf("nested transitions: %v", calls)
	}
	if got := runtime.GOMAXPROCS(0); got != HalfCores() {
		t.Fatalf("nested GOMAXPROCS = %d", got)
	}
	second()
	second()
	if len(calls) != 2 || calls[1] {
		t.Fatalf("idle transitions: %v", calls)
	}
	if got := runtime.GOMAXPROCS(0); got != previous {
		t.Fatalf("restored GOMAXPROCS = %d, want %d", got, previous)
	}
}

// While the whole machine is theirs, builds have every core: from their start, or from the moment it is
// given and until it is taken back.
func TestWholeMachine(t *testing.T) {
	all := max(runtime.NumCPU(), HalfCores()+1)
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(all))
	c := controller{setPriority: func(bool) error { return nil }}
	limit := func(what string, want int) {
		t.Helper()
		if got := runtime.GOMAXPROCS(0); got != min(want, all) {
			t.Fatalf("%s: GOMAXPROCS = %d, want %d", what, got, min(want, all))
		}
	}
	end := c.begin()
	limit("a build", HalfCores())
	c.wholeMachine(true)
	limit("given while it builds", runtime.NumCPU())
	c.wholeMachine(false)
	limit("taken back", HalfCores())
	c.wholeMachine(true)
	end()
	limit("no build", all)
	end = c.begin()
	limit("given before it builds", runtime.NumCPU())
	c.wholeMachine(false)
	end()
	limit("ended", all)
}

// A build child started with a lower limit keeps it while it builds.
func TestBeginNeverRaisesTheLimit(t *testing.T) {
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(1))
	c := controller{setPriority: func(bool) error { return nil }}
	end := c.begin()
	if got := runtime.GOMAXPROCS(0); got != 1 {
		t.Fatalf("busy GOMAXPROCS = %d, want the cap 1", got)
	}
	end()
	if got := runtime.GOMAXPROCS(0); got != 1 {
		t.Fatalf("restored GOMAXPROCS = %d, want 1", got)
	}
}
