// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package jobpriority

import (
	"log/slog"
	"runtime"
	"sync"
)

// ChildCores is the CPU limit for a build child: HalfCores, or this process's own limit when lower.
func ChildCores() int { return min(HalfCores(), runtime.GOMAXPROCS(0)) }

type controller struct {
	mu          sync.Mutex
	active      int
	previous    int
	whole       bool // WholeMachine
	waited      bool // Waited
	setPriority func(bool) error
}

// HalfCores returns the CPU limit used by build processes, unless they have the whole machine
// (WholeMachine, Waited).
func HalfCores() int {
	n := runtime.NumCPU() / 2
	if n < 2 {
		return 2
	}
	return n
}

func (c *controller) begin() func() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.active == 0 {
		c.previous = runtime.GOMAXPROCS(0)
		c.limit()
		if err := c.setPriority(true); err != nil {
			slog.Warn("lower build process priority", "error", err)
		}
		slog.Info("build process priority lowered", "gomaxprocs_before", c.previous, "gomaxprocs_after", runtime.GOMAXPROCS(0))
	}
	c.active++
	var once sync.Once
	return func() { once.Do(c.end) }
}

// limit sets the CPU limit of the builds that run: every core with the whole machine, else HalfCores. It
// never passes the limit the process had: a build child started with a lower one keeps it.
func (c *controller) limit() {
	n := HalfCores()
	if c.whole || c.waited {
		n = runtime.NumCPU()
	}
	runtime.GOMAXPROCS(min(n, c.previous))
}

// give sets one of the two reasons to give the builds the whole machine; without either they have half
// of it.
func (c *controller) give(reason *bool, on bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if *reason == on {
		return
	}
	*reason = on
	if c.active > 0 {
		c.limit()
		slog.Info("build processor limit", "whole_machine", c.whole, "waited", c.waited, "gomaxprocs", runtime.GOMAXPROCS(0))
	}
}

func (c *controller) end() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.active--
	if c.active == 0 {
		before := runtime.GOMAXPROCS(c.previous)
		if err := c.setPriority(false); err != nil {
			slog.Warn("restore build process priority", "error", err)
		}
		slog.Info("build process priority restored", "gomaxprocs_before", before, "gomaxprocs_after", c.previous)
	}
}
