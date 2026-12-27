// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// setupStepOf is a state's step of a key.
func setupStepOf(state setupResponse, key string) setupStep {
	for _, s := range state.Steps {
		if s.Key == key {
			return s
		}
	}
	return setupStep{}
}

func TestSetupHasNoMapGate(t *testing.T) {
	for _, step := range setupSteps() {
		if strings.HasPrefix(step.Key, "map-") {
			t.Fatalf("map gates setup: %s", step.Key)
		}
	}
}

func TestSetupStatesAndRetry(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(map[bool]string{false: "ready", true: "retry"}[fail], func(t *testing.T) {
			dir := t.TempDir()
			root, err := store.New(dir)
			if err != nil {
				t.Fatal(err)
			}
			var mu sync.Mutex
			ready := map[string]bool{}
			calls := map[string]int{}
			for _, s := range setupSteps() {
				if s.job != "" {
					ready[s.job] = true
				}
			}
			if fail {
				ready[meshjobs.JobWeaponIcons] = false
			}
			isReady := func(k string) bool { mu.Lock(); defer mu.Unlock(); return ready[k] }
			r, err := meshjobs.New(func(_ context.Context, k, _, _ string) (meshjobs.BuildResult, error) {
				mu.Lock()
				defer mu.Unlock()
				calls[k]++
				if calls[k] == 1 {
					return meshjobs.BuildResult{}, errors.New("broken")
				}
				ready[k] = true
				return meshjobs.BuildResult{Bytes: 42}, nil
			}, "", isReady)
			if err != nil {
				t.Fatal(err)
			}
			r.SetOutdated(func(k string) bool { return !isReady(k) })
			r.Start()
			defer r.Stop(time.Second)
			h := serverHandlers{root: root, jobs: r, coatingsSetup: &coatingsSetupJob{}}
			h.setup = newSetupTracker(dir)
			if fail {
				r.Enqueue(meshjobs.JobWeaponIcons)
			}
			h.setup.startWith(h, "", true, isReady)
			state := h.setup.update(h)
			if !fail {
				if state.Phase != "ready" {
					t.Fatalf("phase %s", state.Phase)
				}
				for _, s := range state.Steps {
					if s.State != "done" {
						t.Fatalf("%s: %s", s.Key, s.State)
					}
				}
			} else {
				deadline := time.Now().Add(3 * time.Second)
				for state.Phase != "failed" && time.Now().Before(deadline) {
					time.Sleep(time.Millisecond)
					state = h.setup.update(h)
				}
				if state.Phase != "failed" {
					t.Fatal("missing failure")
				}
				w := httptest.NewRecorder()
				h.handleSetupRetry(w, httptest.NewRequest("POST", "/api/setup/retry", nil))
				if w.Code != 200 {
					t.Fatal(w.Code)
				}
				deadline = time.Now().Add(3 * time.Second)
				for time.Now().Before(deadline) {
					state = h.setup.update(h)
					if setupStepOf(state, "icons").State == "done" {
						break
					}
					time.Sleep(time.Millisecond)
				}
				if s := setupStepOf(state, "icons"); s.State != "done" {
					t.Fatalf("retry: %+v", s)
				}
				mu.Lock()
				if calls[meshjobs.JobWeaponIcons] != 2 || len(calls) != 1 {
					t.Errorf("calls: %v", calls)
				}
				mu.Unlock()
			}
			raw, err := os.ReadFile(filepath.Join(dir, "logs", "setup-steps.jsonl"))
			if err != nil {
				t.Fatal(err)
			}
			lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
			var line map[string]any
			if err = json.Unmarshal([]byte(lines[0]), &line); err != nil {
				t.Fatal(err)
			}
			for _, k := range []string{"step", "start", "end", "seconds", "bytes", "result", "build"} {
				if _, ok := line[k]; !ok {
					t.Errorf("missing %s", k)
				}
			}
		})
	}
}

func TestSetupOnlyOutdatedRuns(t *testing.T) {
	dir := t.TempDir()
	root, err := store.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	release := make(chan struct{})
	started := make(chan struct{})
	ready := func(k string) bool { return k != meshjobs.JobWeaponIcons }
	r, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
		close(started)
		<-release
		return meshjobs.BuildResult{}, errors.New("test stop")
	}, "", ready)
	if err != nil {
		t.Fatal(err)
	}
	r.SetOutdated(func(k string) bool { return k == meshjobs.JobWeaponIcons })
	r.Start()
	defer r.Stop(time.Second)
	h := serverHandlers{root: root, jobs: r, coatingsSetup: &coatingsSetupJob{}}
	h.setup = newSetupTracker(dir)
	r.Enqueue(meshjobs.JobWeaponIcons)
	<-started
	h.setup.startWith(h, "", true, ready)
	state := h.setup.update(h)
	if state.Phase != "running" {
		t.Errorf("phase %s", state.Phase)
	}
	for _, s := range state.Steps {
		if s.Key == "icons" {
			if s.State != "running" {
				t.Errorf("icons: %s", s.State)
			}
		} else if s.Key != "warmup" && s.State != "done" {
			t.Errorf("%s: %s", s.Key, s.State)
		}
	}
	close(release)
}

func TestSetupQueuesVehiclesOnReady(t *testing.T) {
	for _, tc := range []struct {
		name                                                               string
		fullReady, armsFullReady, vehicleReady, readOnly, found, immediate bool
		wantFull, wantArmsFull, wantVehicle                                bool
	}{
		{"transition", false, false, false, false, true, false, true, true, true},
		{"immediate", false, false, false, false, true, true, true, true, true},
		{"full already built", true, false, false, false, true, true, false, true, true},
		{"arms full already built", false, true, false, false, true, true, true, false, true},
		{"vehicles already built", false, false, true, false, true, true, true, true, false},
		{"both already built", true, true, true, false, true, true, false, false, false},
		{"read only", false, false, false, true, true, false, false, false, false},
		{"no install", false, false, false, false, false, true, false, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := meshTestStore(t)
			var setupReady atomic.Bool
			setupReady.Store(tc.immediate)
			ready := func(k string) bool {
				switch k {
				case meshjobs.JobWeaponIcons:
					return setupReady.Load()
				case meshjobs.JobWeaponsFull:
					return tc.fullReady
				case meshjobs.JobFirstPersonFull:
					return tc.armsFullReady
				case meshjobs.JobVehicles:
					return tc.vehicleReady
				}
				return true
			}
			jobs, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
				return meshjobs.BuildResult{}, nil
			}, "", ready)
			if err != nil {
				t.Fatal(err)
			}
			h := serverHandlers{root: root, jobs: jobs, readOnly: tc.readOnly, coatingsSetup: &coatingsSetupJob{}}
			tracker := newSetupTracker(root.Dir())
			tracker.startWith(h, "", tc.found, ready)
			if !tc.immediate && tc.found {
				if _, queue := jobs.Activity(); len(queue) != 0 {
					t.Fatalf("queued before ready: %v", queue)
				}
				setupReady.Store(true)
				// Simulate the client finishing warmup after setup's other work.
				tracker.mu.Lock()
				tracker.steps[len(tracker.steps)-1].State = "done"
				tracker.mu.Unlock()
			}
			tracker.update(h)
			tracker.update(h)
			_, queue := jobs.Activity()
			var want []string
			if tc.wantFull {
				want = append(want, meshjobs.JobWeaponsFull)
			}
			if tc.wantArmsFull {
				want = append(want, meshjobs.JobFirstPersonFull)
			}
			if tc.wantVehicle {
				want = append(want, meshjobs.JobVehicles)
			}
			if !reflect.DeepEqual(queue, want) {
				t.Fatalf("queue: %v, want %v", queue, want)
			}
		})
	}
}
