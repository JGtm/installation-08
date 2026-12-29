// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"sync/atomic"
	"testing"
	"time"
)

// Close cancels the background work the server started and returns only once it has ended.
func TestCloseWaitsForTheStartupTasks(t *testing.T) {
	x := openWith(t, Options{DataDir: t.TempDir()})
	ctx := startupContext()
	var ended atomic.Bool
	inBackground(func() {
		<-ctx.Done()
		time.Sleep(50 * time.Millisecond)
		ended.Store(true)
	})
	x.Close(5 * time.Second)
	if !ended.Load() {
		t.Error("Close returned before the background task ended")
	}
	if startupContext().Err() != nil {
		t.Error("the closed host's context stayed bound")
	}
}

// A task that does not end holds Close no longer than its bound.
func TestCloseIsBoundedByATaskThatDoesNotEnd(t *testing.T) {
	x := openWith(t, Options{DataDir: t.TempDir()})
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	inBackground(func() { <-release })
	t0 := time.Now()
	x.Close(100 * time.Millisecond)
	if took := time.Since(t0); took > 5*time.Second {
		t.Errorf("Close took %s", took)
	}
}
