// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package meshjobs

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// memGate is an in-memory Gate standing for the host's inter-process exclusion: two runners that
// share one memGate behave like two processes that share a lock. It records every acquisition.
type memGate struct {
	mu       sync.Mutex
	held     map[string]bool
	acquired []string // keys, in the order they were taken
	released []string // keys, in the order they were given back
	err      error    // Acquire's error, when set
}

func newMemGate() *memGate { return &memGate{held: map[string]bool{}} }

func (g *memGate) take(key string) (func(), bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.held[key] {
		return nil, false
	}
	g.held[key] = true
	g.acquired = append(g.acquired, key)
	return func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		g.held[key] = false
		g.released = append(g.released, key)
	}, true
}

func (g *memGate) Acquire(ctx context.Context, key string) (func(), error) {
	if g.err != nil {
		return nil, g.err
	}
	for {
		if rel, ok := g.take(key); ok {
			return rel, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Millisecond):
		}
	}
}

func (g *memGate) TryAcquire(key string) (func(), bool) { return g.take(key) }

func (g *memGate) log() (acquired, released []string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]string(nil), g.acquired...), append([]string(nil), g.released...)
}

// TestGateTwoRunnersBuildOnce: two runners over one data folder (the fake store) and one shared
// gate, asked for the same module: exactly one build runs, the other runner waits on the gate,
// finds the output there and adopts it.
func TestGateTwoRunnersBuildOnce(t *testing.T) {
	f := newFakeStore(t)
	f.delay = 150 * time.Millisecond
	gate := newMemGate()
	r1, r2 := runnerOf(t, f), runnerOf(t, f)
	r1.SetGate(gate, nil)
	r2.SetGate(gate, nil)
	r1.Start()
	r2.Start()
	defer r1.Stop(2 * time.Second)
	defer r2.Stop(2 * time.Second)

	r1.Enqueue("moda")
	waitBuilding(t, r1, "moda")
	r2.Enqueue("moda") // not on disk yet: it queues, then waits on the gate
	waitBuilding(t, r2, "moda")

	waitState(t, r1, "moda", StateReady)
	waitState(t, r2, "moda", StateReady)
	f.mu.Lock()
	n := f.builds["moda"]
	f.mu.Unlock()
	if n != 1 {
		t.Fatalf("builds of moda = %d, want 1: the second runner must adopt the first's output", n)
	}
	acquired, released := gate.log()
	if !reflect.DeepEqual(acquired, []string{"moda", "moda"}) || !reflect.DeepEqual(released, []string{"moda", "moda"}) {
		t.Fatalf("gate log = acquired %v released %v, want moda twice, each given back", acquired, released)
	}
	if done, total := r2.Progress(); done != 1 || total != 1 {
		t.Fatalf("the adopting runner's progress = %d/%d, want 1/1", done, total)
	}
}

// TestGateDifferentModulesDoNotWait: the gate is per key, so a held key does not stop another
// module from building.
func TestGateDifferentModulesDoNotWait(t *testing.T) {
	f := newFakeStore(t)
	gate := newMemGate()
	if _, ok := gate.TryAcquire("modb"); !ok {
		t.Fatal("setup: modb not free")
	}
	r := runnerOf(t, f)
	r.SetGate(gate, nil)
	r.Start()
	defer r.Stop(2 * time.Second)
	r.Enqueue("moda")
	waitState(t, r, "moda", StateReady)
}

// TestGateKeysOfAJobAreTakenInOrderAndGivenBackReversed: SetGate's key function names what a job
// holds; the keys are taken in the order given and released in the reverse order, around the build.
func TestGateKeysOfAJobAreTakenInOrderAndGivenBackReversed(t *testing.T) {
	f := newFakeStore(t)
	gate := newMemGate()
	r := runnerOf(t, f)
	r.SetGate(gate, func(job string) []string { return []string{job, "shared"} })
	r.Start()
	defer r.Stop(2 * time.Second)
	r.Enqueue("moda")
	waitState(t, r, "moda", StateReady)
	acquired, released := gate.log()
	if !reflect.DeepEqual(acquired, []string{"moda", "shared"}) || !reflect.DeepEqual(released, []string{"shared", "moda"}) {
		t.Fatalf("acquired %v released %v, want [moda shared] then [shared moda]", acquired, released)
	}
}

// TestGateAlreadyReadyIsAdoptedWithoutBuilding: the output appears between the request and the
// gate being obtained (another process built it): nothing is built and the module reads ready.
func TestGateAlreadyReadyIsAdoptedWithoutBuilding(t *testing.T) {
	f := newFakeStore(t)
	gate := newMemGate()
	hold, _ := gate.TryAcquire("moda") // the other process is building it
	r := runnerOf(t, f)
	r.SetGate(gate, nil)
	r.Start()
	defer r.Stop(2 * time.Second)
	r.Enqueue("moda")
	waitBuilding(t, r, "moda")
	f.mu.Lock()
	f.files["moda"] = true // the other process finished
	f.mu.Unlock()
	hold()
	waitState(t, r, "moda", StateReady)
	f.mu.Lock()
	n := f.builds["moda"]
	f.mu.Unlock()
	if n != 0 {
		t.Fatalf("builds = %d, want 0", n)
	}
}

// TestGateCancelWhileWaiting: a build waiting on a held gate is cancelled through its context,
// and the gate is not taken afterwards.
func TestGateCancelWhileWaiting(t *testing.T) {
	f := newFakeStore(t)
	gate := newMemGate()
	hold, _ := gate.TryAcquire("moda")
	defer hold()
	r := runnerOf(t, f)
	r.SetGate(gate, nil)
	r.Start()
	defer r.Stop(2 * time.Second)
	r.Enqueue("moda")
	waitBuilding(t, r, "moda")
	if !r.Cancel("moda") {
		t.Fatal("Cancel of the waiting build = false")
	}
	waitState(t, r, "moda", StateCancelled)
	f.mu.Lock()
	n := f.builds["moda"]
	f.mu.Unlock()
	if n != 0 {
		t.Fatalf("builds = %d, want 0", n)
	}
}

// TestGateErrorFailsTheBuild: a gate that cannot give the key fails the build with its error.
func TestGateErrorFailsTheBuild(t *testing.T) {
	f := newFakeStore(t)
	gate := newMemGate()
	gate.err = errors.New("lock service down")
	r := runnerOf(t, f)
	r.SetGate(gate, nil)
	r.Start()
	defer r.Stop(2 * time.Second)
	r.Enqueue("moda")
	s := waitState(t, r, "moda", StateFailed)
	if !strings.Contains(s.Error, "build gate") || !strings.Contains(s.Error, "lock service down") {
		t.Fatalf("error = %q, want it to name the gate and its cause", s.Error)
	}
}

// TestTryAcquireAllHoldsNothingOnRefusal: when one key is held the keys taken before it are
// given back, and ok is false.
func TestTryAcquireAllHoldsNothingOnRefusal(t *testing.T) {
	gate := newMemGate()
	hold, _ := gate.TryAcquire("b")
	defer hold()
	if _, ok := TryAcquireAll(gate, []string{"a", "b", "c"}); ok {
		t.Fatal("TryAcquireAll succeeded with b held")
	}
	if rel, ok := gate.TryAcquire("a"); !ok {
		t.Fatal("a was left held after the refusal")
	} else {
		rel()
	}
	if rel, ok := TryAcquireAll(gate, []string{"a", "c"}); !ok {
		t.Fatal("TryAcquireAll of free keys refused")
	} else {
		rel()
	}
}
