// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

import (
	"bytes"
	"context"
	"sync"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/basisu"
)

// TestGate — a pass alone under a gate encodes as many images at once as the gate lets through, whatever
// its own Workers say; passes side by side stay within that number together; the files are the same as
// without one.
func TestGate(t *testing.T) {
	in, _ := synthGLB(t)
	want, _, err := CompressGLB(context.Background(), in, Options{Workers: 1})
	if err != nil {
		t.Fatal(err)
	}
	const n = 3
	var mu sync.Mutex
	active, most := 0, 0
	full := make(chan struct{})
	o := Options{
		Workers: 1,
		// Called at the start of an image's encode: the first ones wait until n are in it.
		Preset: func(c Class) basisu.Options {
			mu.Lock()
			if active++; active > most {
				if most = active; most == n {
					close(full)
				}
			}
			mu.Unlock()
			select {
			case <-full:
			case <-time.After(10 * time.Second):
			}
			return Preset(c)
		},
		Progress: func(int, int) {
			mu.Lock()
			active--
			mu.Unlock()
		},
	}
	ctx := WithGate(context.Background(), n)
	pass := func() {
		out, _, err := CompressGLB(ctx, in, o)
		if err != nil {
			t.Error(err)
		} else if !bytes.Equal(out, want) {
			t.Error("a different file under the gate")
		}
	}
	pass()
	if most != n {
		t.Fatalf("a pass alone encoded %d images at once, want %d", most, n)
	}
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(pass)
	}
	wg.Wait()
	if most != n || active != 0 {
		t.Fatalf("four passes encoded %d images at once, want %d (%d left open)", most, n, active)
	}
}

// TestGateCancelled — a pass that waits for the gate ends with its context.
func TestGateCancelled(t *testing.T) {
	in, _ := synthGLB(t)
	ctx, cancel := context.WithCancel(WithGate(context.Background(), 1))
	gate := ctx.Value(gateKey{}).(chan struct{})
	gate <- struct{}{} // another pass's image
	time.AfterFunc(20*time.Millisecond, cancel)
	if _, _, err := CompressGLB(ctx, in, Options{}); err == nil {
		t.Fatal("a pass ended without the gate")
	}
}
