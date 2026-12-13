// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// serve_coatings_setup_stop_test.go — stopping the coatings setup job: its run is cancelled,
// stop waits for it to end, and a run that ended on the cancel queues no library rebuild.

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/ekursetup"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/spartanpieces"
)

func TestCoatingsSetupStopCancelsAndWaits(t *testing.T) {
	t.Setenv(spartanpieces.EkurEnv, "")
	counter, jobs := newBuildCounter(t, "")
	h := newTestHandlers(newFakeStore(t), jobs)
	started := make(chan struct{})
	var finished atomic.Bool
	h.coatingsSetup.run = func(ctx context.Context, _ func(ekursetup.Stage)) error {
		close(started)
		<-ctx.Done()
		time.Sleep(50 * time.Millisecond) // the run takes a moment to wind down
		finished.Store(true)
		return ctx.Err()
	}
	if _, ok := h.startCoatingsSetup(); !ok {
		t.Fatal("setup not started")
	}
	<-started

	h.coatingsSetup.stop()
	if !finished.Load() {
		t.Fatal("stop returned before the setup run ended")
	}
	if _, ok := h.startCoatingsSetup(); ok {
		t.Fatal("a setup started after stop")
	}
	time.Sleep(100 * time.Millisecond)
	for _, module := range coatingLibraryModules {
		if n := counter.count(module); n != 0 || jobs.Snapshot(module).State != meshjobs.StateAbsent {
			t.Fatalf("library %s queued after the stop (builds %d, state %v)", module, n, jobs.Snapshot(module).State)
		}
	}
}
