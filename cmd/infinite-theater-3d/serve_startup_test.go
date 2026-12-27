// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// serve_startup_test.go — the serve startup step: with a fake store, a fake runner and a
// fake readiness function, the step enqueues every one-time library that is not ready yet,
// in the fixed order, skips an output that is already on disk, never queues a match's map mesh
// or variant layer, and queues nothing when no game install is found. No test uses
// a real game install.

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/spartanpieces"
	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// writeEkurExport writes the five entries of the Ekur contract into dir, making it a valid
// export (spartanpieces.EkurValid).
func writeEkurExport(t *testing.T, dir string) {
	t.Helper()
	for _, e := range spartanpieces.EkurEntries {
		p := filepath.Join(dir, e.Name)
		if e.IsDir {
			if err := os.MkdirAll(p, 0o700); err != nil {
				t.Fatal(err)
			}
		} else {
			if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte("{}"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// startupTestStore builds a temp store with three matches: "aaaa" and "bbbb" share the map
// module "moda" (bbbb stores a map variant), "cccc" is on "modb". Neither module has a mesh
// file on disk, and the libraries are unbuilt. (The match ids are hex: a variant job id is
// a match id and must validate.)
func startupTestStore(t *testing.T) *store.Root {
	t.Helper()
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for id, module := range map[string]string{"aaaa": "moda", "bbbb": "moda", "cccc": "modb"} {
		if err := root.SaveMatchMeta(id, store.Match{MatchID: id, MapName: "M", MapModule: module, ImportedAt: "2026-01-01T00:00:00Z"}); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(variantPath(root, "bbbb", "map.mvar"), []byte("mvar"), 0o600); err != nil {
		t.Fatal(err)
	}
	return root
}

// recordingRunner is a meshjobs.Runner that only records the modules it is asked to
// enqueue: its builder is a no-op and its ready callback is the test's fake, so no build
// ever runs and nothing is on disk. ready is the same fake handed to the runner, the one
// the startup step checks.
type recordingRunner struct {
	*meshjobs.Runner
	ready   func(string) bool
	ordered []string
}

// Enqueue records the request, then defers to the runner's real Enqueue (dedupe, state).
func (r *recordingRunner) Enqueue(module string) meshjobs.Snapshot {
	r.ordered = append(r.ordered, module)
	return r.Runner.Enqueue(module)
}

func (r *recordingRunner) modules() []string {
	out := make([]string, len(r.ordered))
	copy(out, r.ordered)
	return out
}

func newRecordingRunner(t *testing.T, ready func(string) bool) *recordingRunner {
	t.Helper()
	r, err := meshjobs.New(func(ctx context.Context, module, gameRoot, out string) (meshjobs.BuildResult, error) {
		return meshjobs.BuildResult{}, nil
	}, "", ready)
	if err != nil {
		t.Fatal(err)
	}
	rec := &recordingRunner{Runner: r, ready: ready}
	r.SetDest(func(module string) string { return module })
	return rec
}

// startupBuilds are the one-time builds in the order the startup step enqueues them.
var startupBuilds = []string{
	meshjobs.JobWeaponIcons, meshjobs.JobHudIcons, meshjobs.JobRanks, meshjobs.JobBackdrop, meshjobs.JobAnnouncer,
	meshjobs.JobVehicles, meshjobs.JobWeapons, meshjobs.JobFirstPerson, meshjobs.JobSpartanPieces,
}

// startupBuildsBut is startupBuilds without the ones named.
func startupBuildsBut(ready ...string) []string {
	return slices.DeleteFunc(slices.Clone(startupBuilds), func(m string) bool { return slices.Contains(ready, m) })
}

// TestStartupBuildsLibrariesInOrder — the startup step enqueues the one-time builds in the fixed
// order and nothing else.
func TestStartupBuildsLibrariesInOrder(t *testing.T) {
	rr := newRecordingRunner(t, func(string) bool { return false })
	enqueueStartupBuilds(rr, rr.ready, false)
	if got := rr.modules(); !reflect.DeepEqual(got, startupBuilds) {
		t.Fatalf("queued = %v, want %v", got, startupBuilds)
	}
}

// TestStartupBuildsAreSetupSteps — every one-time build is a step of the setup screen, whose rows stand
// in the queue's order: none is left to run behind the open app.
func TestStartupBuildsAreSetupSteps(t *testing.T) {
	var steps []string
	for _, s := range setupSteps() {
		if s.job != "" {
			steps = append(steps, s.job)
		}
	}
	if !reflect.DeepEqual(steps, startupBuilds) {
		t.Fatalf("setup's builds = %v, want %v", steps, startupBuilds)
	}
}

// TestStartupBuildsSkipsReady — an output that is already on disk is not queued.
func TestStartupBuildsSkipsReady(t *testing.T) {
	ready := map[string]bool{meshjobs.JobWeaponIcons: true, meshjobs.JobFirstPerson: true}
	rr := newRecordingRunner(t, func(m string) bool { return ready[m] })
	enqueueStartupBuilds(rr, rr.ready, false)
	want := startupBuildsBut(meshjobs.JobWeaponIcons, meshjobs.JobFirstPerson)
	if got := rr.modules(); !reflect.DeepEqual(got, want) {
		t.Fatalf("queued = %v, want %v", got, want)
	}
}

// TestStartupBuildsNoInstall — when no game install is found the startup step queues
// nothing, whatever the store holds.
func TestStartupBuildsNoInstall(t *testing.T) {
	root := startupTestStore(t)
	rr := newRecordingRunner(t, func(string) bool { return false })
	t.Setenv("LEVELUP_HALO_DEPLOY", filepath.Join(t.TempDir(), "absent"))
	runServeStartup(rr, rr.ready, root, "", nil)
	if got := rr.modules(); len(got) != 0 {
		t.Fatalf("queued = %v, want nothing (no install)", got)
	}
}

// TestStartupBuildsFoundInstall — when the install is found the startup step enqueues the one-time
// builds, in order, and no map mesh or variant layer for the store's matches (those build
// when a match is opened).
func TestStartupBuildsFoundInstall(t *testing.T) {
	root := startupTestStore(t)
	rr := newRecordingRunner(t, func(string) bool { return false })
	t.Setenv("LEVELUP_HALO_DEPLOY", t.TempDir())
	runServeStartup(rr, rr.ready, root, "", nil)
	if got := rr.modules(); !reflect.DeepEqual(got, startupBuilds) {
		t.Fatalf("queued = %v, want only the one-time builds %v", got, startupBuilds)
	}
}

// TestStartupStartsCoatingsSetup — with a found install, no valid export and no override,
// the startup starts the coatings setup and leaves the three coating libraries unqueued
// (the setup's own completion step queues them).
func TestStartupStartsCoatingsSetup(t *testing.T) {
	root := startupTestStore(t)
	rr := newRecordingRunner(t, func(string) bool { return false })
	deploy := t.TempDir()
	started := false
	runServeStartup(rr, rr.ready, root, deploy, func() { started = true })
	if !started {
		t.Fatal("the coatings setup was not started (no valid export, no override, install found)")
	}
	for _, module := range coatingLibraryModules {
		if slices.Contains(rr.modules(), module) {
			t.Fatalf("queued = %v: the startup enqueued coating library %s; the setup must queue it", rr.modules(), module)
		}
	}
	// The other one-time builds are still enqueued.
	for _, module := range startupBuildsBut(coatingLibraryModules...) {
		if !slices.Contains(rr.modules(), module) {
			t.Fatalf("queued = %v, want %s enqueued", rr.modules(), module)
		}
	}
}

// TestStartupValidExportSkipsSetup — with a valid export in <data>/ekur the startup does
// not run the setup and enqueues the three coating libraries as today.
func TestStartupValidExportSkipsSetup(t *testing.T) {
	root := startupTestStore(t)
	writeEkurExport(t, spartanpieces.DataEkurDir(root.Dir()))
	rr := newRecordingRunner(t, func(string) bool { return false })
	deploy := t.TempDir()
	started := false
	runServeStartup(rr, rr.ready, root, deploy, func() { started = true })
	if started {
		t.Fatal("the setup ran with a valid export in place")
	}
	for _, module := range coatingLibraryModules {
		if !slices.Contains(rr.modules(), module) {
			t.Fatalf("queued = %v, want the coating library %s enqueued", rr.modules(), module)
		}
	}
}

// TestStartupDamagedExportStartsSetup — an export archive that does not open is written anew.
func TestStartupDamagedExportStartsSetup(t *testing.T) {
	root := startupTestStore(t)
	dir := spartanpieces.DataEkurDir(root.Dir())
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, spartanpieces.EkurArchive), []byte("not an archive"), 0o600); err != nil {
		t.Fatal(err)
	}
	rr := newRecordingRunner(t, func(string) bool { return false })
	started := false
	runServeStartup(rr, rr.ready, root, t.TempDir(), func() { started = true })
	if !started {
		t.Fatal("the coatings setup was not started over a damaged archive")
	}
}

// TestStartupOverrideSkipsSetup — with the override variable set the startup never runs
// the setup and enqueues the three coating libraries as today.
func TestStartupOverrideSkipsSetup(t *testing.T) {
	root := startupTestStore(t)
	rr := newRecordingRunner(t, func(string) bool { return false })
	deploy := t.TempDir()
	t.Setenv(spartanpieces.EkurEnv, t.TempDir())
	started := false
	runServeStartup(rr, rr.ready, root, deploy, func() { started = true })
	if started {
		t.Fatal("the setup ran under the override")
	}
	for _, module := range coatingLibraryModules {
		if !slices.Contains(rr.modules(), module) {
			t.Fatalf("queued = %v, want the coating library %s enqueued", rr.modules(), module)
		}
	}
}
