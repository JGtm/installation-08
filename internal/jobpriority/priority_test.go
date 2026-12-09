// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package jobpriority

import (
	"runtime"
	"testing"
)

func TestBusyIdleTransitions(t *testing.T) {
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
