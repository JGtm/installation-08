// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

// host_tasks.go - the background work of a host process: what the generated server starts on its
// own goroutines (the startup's cleanups and backfill, the adoption of a layer), tracked so that
// Close can cancel it and wait for it. Written by hand: tools/genhostserver never touches it.

import (
	"context"
	"sync"
	"time"
)

// tasksFloor is the least Close waits for cancelled tasks, when the build queue used up its grace.
const tasksFloor = 500 * time.Millisecond

// hostTasks is the background work of one Host.
type hostTasks struct {
	ctx    context.Context
	cancel context.CancelFunc

	mu     sync.Mutex
	closed bool
	wg     sync.WaitGroup
}

func newHostTasks() *hostTasks {
	ctx, cancel := context.WithCancel(context.Background())
	return &hostTasks{ctx: ctx, cancel: cancel}
}

// bind makes the generated server's background work this host's; the returned function puts the
// app's own back.
func (t *hostTasks) bind() func() {
	oldRun, oldCtx := inBackground, startupContext
	inBackground = t.run
	startupContext = func() context.Context { return t.ctx }
	return func() { inBackground, startupContext = oldRun, oldCtx }
}

// begin counts one task in; false once the host is closing, and then nothing is to be started.
func (t *hostTasks) begin() (done func(), ok bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed {
		return nil, false
	}
	t.wg.Add(1)
	return t.wg.Done, true
}

// run is inBackground for a host.
func (t *hostTasks) run(f func()) {
	done, ok := t.begin()
	if !ok {
		return
	}
	go func() {
		defer done()
		f()
	}()
}

// close cancels the tasks and refuses any later one.
func (t *hostTasks) close() {
	t.mu.Lock()
	t.closed = true
	t.mu.Unlock()
	t.cancel()
}

// wait waits for the tasks to end, at most bound; false when one had not.
func (t *hostTasks) wait(bound time.Duration) bool {
	ended := make(chan struct{})
	go func() {
		t.wg.Wait()
		close(ended)
	}()
	select {
	case <-ended:
		return true
	case <-time.After(bound):
		return false
	}
}
