// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/jobpriority"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

type setupStep struct {
	Key      string  `json:"key"`
	Label    string  `json:"label"`
	State    string  `json:"state"`
	Progress float64 `json:"progress"`
	// Seconds is how long the step took, or has run.
	Seconds float64 `json:"seconds"`
	// Expected is how long it takes on this PC, in seconds, as far as the steps behind it tell
	// (setupClock).
	Expected float64 `json:"expected"`
	// Detail is what the running step is at ("Pieces 318/452"), empty when its build does not say.
	Detail string `json:"detail,omitempty"`
	// Skipped: its files were there before this setup, so it takes no time.
	Skipped bool   `json:"skipped,omitempty"`
	Bytes   int64  `json:"bytes"`
	Error   string `json:"error,omitempty"`
	job     string
	// share is the seconds the step took on the reference PC (setupSteps).
	share  float64
	start  time.Time
	logged bool
}
type setupResponse struct {
	Phase string      `json:"phase"`
	Steps []setupStep `json:"steps"`
	// Overall is the part of setup's time that is behind it, 0 to 1, and Left the seconds to go.
	Overall float64 `json:"overall"`
	Left    float64 `json:"left"`
}
type setupTracker struct {
	mu           sync.Mutex
	dir          string
	started      time.Time
	clock        setupClock
	steps        []setupStep
	totalLogged  bool
	game         string
	installError bool
	// gameProblem: why nothing can be built from the game, shown when installError is set.
	gameProblem string
}

func newSetupTracker(dir string) *setupTracker { return &setupTracker{dir: dir, started: time.Now()} }

// setupSteps are setup's steps: every build the app does once, so that none runs behind the open app and
// takes the processor from the picture. Each has the seconds it took in a first start on the reference PC
// (12 threads of a desktop processor of 2024, 2026-12-27). Only how they compare matters: the screen's bars
// and its time to go are shares of them, scaled by this PC's own pace (setupClock). The coatings step counts
// nothing: it starts beside the first build and is through before it.
func setupSteps() []setupStep {
	defs := []struct {
		key, label, job string
		share           float64
	}{
		{"coatings", "Coatings", "", 0},
		{"icons", "Icons", meshjobs.JobWeaponIcons, 3.5}, {"hud", "HUD", meshjobs.JobHudIcons, 2.5},
		{"ranks", "Ranks", meshjobs.JobRanks, 0.5}, {"backdrop", "Backdrop", meshjobs.JobBackdrop, 0.1},
		{"announcer", "Announcer", meshjobs.JobAnnouncer, 11}, {"vehicles", "Vehicles", meshjobs.JobVehicles, 16.5},
		{"weapons", "Weapons", meshjobs.JobWeapons, 12}, {"arms", "Arms", meshjobs.JobFirstPerson, 8},
		{"armor", "Armor", meshjobs.JobSpartanPieces, 20.5},
		{"warmup", "Warmup", "", 1},
	}
	steps := make([]setupStep, 0, len(defs))
	for _, d := range defs {
		steps = append(steps, setupStep{Key: d.key, Label: d.label, job: d.job, share: d.share, State: "pending"})
	}
	return steps
}

// step is the step of a key.
func (t *setupTracker) step(key string) *setupStep {
	for i := range t.steps {
		if t.steps[i].Key == key {
			return &t.steps[i]
		}
	}
	return &setupStep{}
}

type setupLogLine struct {
	Step    string    `json:"step"`
	Start   time.Time `json:"start"`
	End     time.Time `json:"end"`
	Seconds float64   `json:"seconds"`
	Bytes   int64     `json:"bytes"`
	Result  string    `json:"result"`
	Build   string    `json:"build"`
}

func (t *setupTracker) log(step string, start time.Time, bytes int64, result string) {
	end := time.Now()
	if start.IsZero() {
		start = end
	}
	line, err := json.Marshal(setupLogLine{step, start, end, end.Sub(start).Seconds(), bytes, result, Version})
	if err != nil {
		return
	}
	if err = os.MkdirAll(filepath.Join(t.dir, logsDirName()), 0755); err != nil {
		return
	}
	f, err := os.OpenFile(filepath.Join(t.dir, logsDirName(), "setup-steps.jsonl"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(append(line, '\n'))
}

// skip marks a step whose files are there already.
func (s *setupStep) skip() { s.State, s.Progress, s.Skipped = "done", 1, true }

// again puts a step back in line.
func (s *setupStep) again() {
	s.State, s.Progress, s.Seconds, s.Skipped, s.Error = "pending", 0, 0, false, ""
	s.logged, s.start = false, time.Now()
}

func (t *setupTracker) finish(s *setupStep, result string) {
	if s.logged {
		return
	}
	s.logged = true
	s.Seconds = time.Since(s.start).Seconds()
	if s.start.IsZero() {
		s.Seconds = 0
	}
	t.log(s.Key, s.start, s.Bytes, result)
}
func (t *setupTracker) start(h serverHandlers, game string) {
	t.gameProblem = gameProblem(game)
	t.startWith(h, game, t.gameProblem == "", func(key string) bool { return jobModuleReady(h.root, key) })
}
func (t *setupTracker) startWith(h serverHandlers, game string, found bool, ready func(string) bool) {
	t.mu.Lock()
	t.game = game
	t.steps = setupSteps()
	t.installError = !found
	h.coatingsSetup.mu.Lock()
	coatingActive := h.coatingsSetup.active
	h.coatingsSetup.mu.Unlock()
	anyWork := coatingActive
	for i := range t.steps {
		s := &t.steps[i]
		s.start = time.Now()
		if s.Key == "warmup" {
			continue
		}
		if s.Key == "coatings" {
			if !coatingActive {
				s.skip()
				t.finish(s, "skipped-ready")
			}
			continue
		}
		if !t.installError && ready(s.job) && !(coatingActive && (s.Key == "weapons" || s.Key == "arms" || s.Key == "armor")) {
			s.skip()
			t.finish(s, "skipped-ready")
			continue
		}
		anyWork = true
	}
	if !anyWork && !t.installError {
		s := t.step("warmup")
		s.skip()
		t.finish(s, "skipped-ready")
	}
	if t.installError {
		s := t.step("icons")
		s.State = "failed"
		s.Error = t.gameProblem
		t.finish(s, "failed")
	}
	t.mu.Unlock()
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for range ticker.C {
			if t.update(h).Phase == "ready" {
				return
			}
		}
	}()
	t.update(h)
}
func (t *setupTracker) update(h serverHandlers) setupResponse {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.steps) == 0 {
		return setupResponse{Phase: "ready", Steps: []setupStep{}, Overall: 1}
	}
	h.coatingsSetup.mu.Lock()
	cs := h.coatingsSetup.state
	active := h.coatingsSetup.active
	rebuild := maps.Clone(h.coatingsSetup.rebuild)
	h.coatingsSetup.mu.Unlock()
	for i := range t.steps {
		s := &t.steps[i]
		if s.State == "done" || s.State == "failed" || t.installError {
			continue
		}
		if s.Key == "warmup" {
			continue
		}
		if s.Key == "coatings" {
			if active {
				s.State = "running"
				s.Seconds = time.Since(s.start).Seconds()
			} else if cs.State == setupFailed {
				s.State = "failed"
				s.Error = cs.Error
				t.finish(s, "failed")
			} else if cs.State == setupReady {
				s.State = "done"
				s.Progress = 1
				t.finish(s, "done")
			}
			continue
		}
		if active && (s.Key == "weapons" || s.Key == "arms" || s.Key == "armor") {
			continue
		}
		snap := h.jobs.Snapshot(s.job)
		if rebuild[s.job] && snap.State != meshjobs.StateBuilding {
			continue // the build that ended read the old export; the next is about to be queued
		}
		switch snap.State {
		case meshjobs.StateBuilding:
			s.State = "running"
			s.Progress = snap.Progress
			s.Detail = snap.Stage
			if !snap.StartedAt.IsZero() {
				s.start = snap.StartedAt
			}
			s.Seconds = float64(snap.ElapsedMs) / 1000
		case meshjobs.StateQueued:
			s.State = "pending"
		case meshjobs.StateReady:
			s.Bytes = snap.Bytes
			if snap.Took == 0 && s.State == "pending" {
				// Nothing was built for it: its files were there.
				s.skip()
				t.finish(s, "skipped-ready")
				continue
			}
			s.State = "done"
			s.Progress = 1
			// The build's own time: one that began and ended between two looks never showed its start.
			if snap.Took > 0 {
				s.start = time.Now().Add(-snap.Took)
			}
			t.finish(s, "done")
		case meshjobs.StateFailed, meshjobs.StateCancelled:
			s.State = "failed"
			s.Error = snap.Error
			if s.Error == "" {
				s.Error = "Build cancelled"
			}
			t.finish(s, "failed")
		}
	}
	phase := "ready"
	for i := range t.steps {
		s := &t.steps[i]
		if s.State != "running" {
			s.Detail = ""
		}
		if s.State == "failed" {
			phase = "failed"
		} else if s.State != "done" && phase != "failed" {
			phase = "running"
		}
	}
	// Nothing of the app is up behind the screen: its builds have the whole PC.
	jobpriority.WholeMachine(phase == "running")
	overall, left := t.clock.look(time.Now(), phase == "running", t.steps)
	terminal := true
	for _, step := range t.steps {
		if step.Key != "warmup" && step.State != "done" && step.State != "failed" {
			terminal = false
		}
	}
	if !t.totalLogged && (phase == "ready" || (phase == "failed" && terminal)) {
		t.totalLogged = true
		result := "done"
		if phase == "failed" {
			result = "failed"
		}
		t.log("total", t.started, 0, result)
	}
	steps := append([]setupStep(nil), t.steps...)
	return setupResponse{Phase: phase, Steps: steps, Overall: overall, Left: left}
}
func (h serverHandlers) handleSetupState(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, h.setup.update(h))
}
func (h serverHandlers) handleSetupRetry(w http.ResponseWriter, r *http.Request) {
	if !originAllowed(r) {
		writeJSON(w, 403, map[string]string{"error": "origin_not_allowed"})
		return
	}
	t := h.setup
	t.mu.Lock()
	if t.installError {
		t.gameProblem = gameProblem(t.game)
	}
	if t.installError && t.gameProblem == "" {
		t.installError = false
		runServeStartup(h.jobs, func(key string) bool { return jobModuleReady(h.root, key) }, h.root, t.game, func() { h.startCoatingsSetup() })
		h.coatingsSetup.mu.Lock()
		coatingActive := h.coatingsSetup.active
		h.coatingsSetup.mu.Unlock()
		if coatingActive {
			t.step("coatings").again()
		}
	}
	t.totalLogged = false
	for i := range t.steps {
		s := &t.steps[i]
		if s.State != "failed" {
			continue
		}
		if t.installError {
			s.Error = t.gameProblem
			continue
		}
		s.again()
		if s.Key == "coatings" {
			h.startCoatingsSetup()
			// Its libraries were built without coatings and are built again with them: they are waited for.
			for j := range t.steps {
				if l := &t.steps[j]; l.State == "done" && slices.Contains(coatingLibraryModules, l.job) {
					l.again()
				}
			}
		} else if s.job != "" {
			h.jobs.Enqueue(s.job)
		}
	}
	t.mu.Unlock()
	writeJSON(w, 200, t.update(h))
}
func (h serverHandlers) handleSetupClientStep(w http.ResponseWriter, r *http.Request) {
	if !originAllowed(r) {
		writeJSON(w, 403, map[string]string{"error": "origin_not_allowed"})
		return
	}
	var v struct {
		Started bool    `json:"started"`
		Seconds float64 `json:"seconds"`
		Error   string  `json:"error"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&v) != nil || v.Seconds < 0 || v.Seconds > 3600 {
		writeJSON(w, 400, map[string]string{"error": "invalid client step"})
		return
	}
	t := h.setup
	t.mu.Lock()
	for i := range t.steps {
		s := &t.steps[i]
		if s.Key != "warmup" || s.State == "done" {
			continue
		}
		if v.Started {
			s.State = "running"
			continue
		}
		s.start = time.Now().Add(-time.Duration(v.Seconds * float64(time.Second)))
		if v.Error != "" {
			// Warmup only saves the first viewer open some time: a failure is logged, never
			// a reason to hold the app behind the setup screen.
			s.State = "done"
			s.Progress = 1
			t.finish(s, "failed")
		} else {
			s.State = "done"
			s.Progress = 1
			t.finish(s, "done")
		}
	}
	t.mu.Unlock()
	writeJSON(w, 200, t.update(h))
}
