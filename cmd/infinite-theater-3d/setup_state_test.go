// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/llampwall/infinite-theater-3d/internal/ekursetup"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/store"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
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

// TestSetupLeavesNoBuildBehind — once every step has ended, no build is queued: nothing runs behind the
// open app.
func TestSetupLeavesNoBuildBehind(t *testing.T) {
	root := meshTestStore(t)
	ready := func(string) bool { return true }
	jobs, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
		return meshjobs.BuildResult{}, nil
	}, "", ready)
	if err != nil {
		t.Fatal(err)
	}
	h := serverHandlers{root: root, jobs: jobs, coatingsSetup: &coatingsSetupJob{}}
	tracker := newSetupTracker(root.Dir())
	tracker.startWith(h, "", true, ready)
	if state := tracker.update(h); state.Phase != "ready" {
		t.Fatalf("phase %s", state.Phase)
	}
	if active, queue := jobs.Activity(); active != nil || len(queue) != 0 {
		t.Fatalf("building %v, queued %v", active, queue)
	}
}

// TestSetupRetryOfCoatingsWaitsForItsLibraries — the coatings failed, so their three libraries were built
// without them. A retry that works builds the three again, and setup is not over before they are.
func TestSetupRetryOfCoatingsWaitsForItsLibraries(t *testing.T) {
	root := meshTestStore(t)
	var mu sync.Mutex
	stale := map[string]bool{}
	for _, m := range coatingLibraryModules {
		stale[m] = true
	}
	built, runs := map[string]int{}, 0
	release := make(chan struct{})
	ready := func(k string) bool { mu.Lock(); defer mu.Unlock(); return !stale[k] }
	jobs, err := meshjobs.New(func(_ context.Context, k, _, _ string) (meshjobs.BuildResult, error) {
		mu.Lock()
		built[k]++
		again := built[k] > 1
		mu.Unlock()
		if again {
			<-release
		}
		mu.Lock()
		stale[k] = false
		mu.Unlock()
		return meshjobs.BuildResult{Bytes: 1}, nil
	}, "", ready)
	if err != nil {
		t.Fatal(err)
	}
	jobs.SetOutdated(func(k string) bool { return !ready(k) })
	jobs.Start()
	defer jobs.Stop(time.Second)
	h := serverHandlers{root: root, jobs: jobs, coatingsSetup: &coatingsSetupJob{run: func(context.Context, func(ekursetup.Stage)) error {
		mu.Lock()
		defer mu.Unlock()
		if runs++; runs == 1 {
			return errors.New("broken")
		}
		for _, m := range coatingLibraryModules {
			stale[m] = true // the new export
		}
		return nil
	}}}
	h.setup = newSetupTracker(root.Dir())
	h.startCoatingsSetup()
	h.setup.startWith(h, "", true, ready)
	until := func(what string, ok func(setupResponse) bool) setupResponse {
		t.Helper()
		for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(time.Millisecond) {
			if s := h.setup.update(h); ok(s) {
				return s
			}
		}
		t.Fatalf("%s never came: %+v", what, h.setup.update(h).Steps)
		return setupResponse{}
	}
	done := func(s setupResponse) bool {
		return setupStepOf(s, "weapons").State == "done" && setupStepOf(s, "arms").State == "done" && setupStepOf(s, "armor").State == "done"
	}
	until("the failure and the three libraries", func(s setupResponse) bool { return setupStepOf(s, "coatings").State == "failed" && done(s) })
	h.handleSetupRetry(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/setup/retry", nil))
	s := until("the coatings", func(s setupResponse) bool { return setupStepOf(s, "coatings").State == "done" })
	if done(s) || s.Phase == "ready" {
		t.Fatalf("setup is over with the libraries still to build: %+v", s.Steps)
	}
	close(release)
	until("the libraries again", done)
	mu.Lock()
	defer mu.Unlock()
	for _, m := range coatingLibraryModules {
		if built[m] != 2 {
			t.Errorf("%s built %d times, want 2", m, built[m])
		}
	}
}

// TestSetupWaitsForALibraryBuildingAtTheRetry — the coatings are retried while a library still builds
// without them. That build's end is not the library's: its step stays open until the rebuild is queued.
func TestSetupWaitsForALibraryBuildingAtTheRetry(t *testing.T) {
	root := meshTestStore(t)
	var mu sync.Mutex
	stale, runs := true, 0
	building, release := make(chan struct{}), make(chan struct{})
	ready := func(k string) bool { mu.Lock(); defer mu.Unlock(); return k != meshjobs.JobWeapons || !stale }
	jobs, err := meshjobs.New(func(context.Context, string, string, string) (meshjobs.BuildResult, error) {
		close(building)
		<-release
		mu.Lock()
		stale = false
		mu.Unlock()
		return meshjobs.BuildResult{Bytes: 1}, nil
	}, "", ready)
	if err != nil {
		t.Fatal(err)
	}
	jobs.SetOutdated(func(k string) bool { return !ready(k) })
	jobs.Start()
	defer jobs.Stop(time.Second)
	h := serverHandlers{root: root, jobs: jobs, coatingsSetup: &coatingsSetupJob{requeuePoll: 400 * time.Millisecond, run: func(context.Context, func(ekursetup.Stage)) error {
		mu.Lock()
		defer mu.Unlock()
		if runs++; runs == 1 {
			return errors.New("broken")
		}
		return nil
	}}}
	h.setup = newSetupTracker(root.Dir())
	h.startCoatingsSetup()
	h.setup.startWith(h, "", true, ready)
	until := func(what string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(time.Millisecond) {
			if ok() {
				return
			}
		}
		t.Fatalf("%s never came: %+v", what, h.setup.update(h).Steps)
	}
	step := func(key string) string { return setupStepOf(h.setup.update(h), key).State }
	<-building
	until("the failure", func() bool { return step("coatings") == "failed" && step("weapons") == "running" })
	h.handleSetupRetry(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/setup/retry", nil))
	until("the coatings", func() bool { return step("coatings") == "done" })
	close(release)
	until("the end of the old build", func() bool { return jobs.Snapshot(meshjobs.JobWeapons).State == meshjobs.StateReady })
	if s := step("weapons"); s == "done" {
		t.Fatal("weapons is done before its rebuild is queued")
	}
	until("weapons", func() bool { return step("weapons") == "done" })
}
