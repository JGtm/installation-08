// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// gate_test.go — the host's build gate in the server: the keys a build holds, the removals that
// refuse while a key is held and never wait, the stale library setting aside that is skipped when
// its key is held, and the coatings setup that runs under its own key. The gate is an in-memory
// stand-in for another process; every fixture is a small fake file in a temporary folder.

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/ekursetup"
	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
	"github.com/llampwall/infinite-theater-3d/internal/spartanpieces"
	"github.com/llampwall/infinite-theater-3d/internal/texcompress"
)

// fakeGate is a meshjobs.Gate that records every key it was asked for, waiting or not, and holds
// the keys taken.
type fakeGate struct {
	mu     sync.Mutex
	held   map[string]bool
	tried  []string
	waited []string
	onWait func() // called once Acquire finds its key held, before it waits
}

func newFakeGate() *fakeGate { return &fakeGate{held: map[string]bool{}} }

func (g *fakeGate) grant(key string) (func(), bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.held[key] {
		return nil, false
	}
	g.held[key] = true
	return func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		g.held[key] = false
	}, true
}

func (g *fakeGate) TryAcquire(key string) (func(), bool) {
	g.mu.Lock()
	g.tried = append(g.tried, key)
	g.mu.Unlock()
	return g.grant(key)
}

func (g *fakeGate) Acquire(ctx context.Context, key string) (func(), error) {
	g.mu.Lock()
	g.waited = append(g.waited, key)
	g.mu.Unlock()
	notified := false
	for {
		if rel, ok := g.grant(key); ok {
			return rel, nil
		}
		if !notified && g.onWait != nil {
			notified = true
			g.onWait()
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Millisecond):
		}
	}
}

// isHeld says whether key is held now.
func (g *fakeGate) isHeld(key string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.held[key]
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// TestGateKeysOf: a layer holds the depot beside its own key, every other job its key alone.
func TestGateKeysOf(t *testing.T) {
	for job, want := range map[string][]string{
		variantJobKey("aa01", meshjobs.QualityStandard): {"variant:aa01", gateKeyTextures},
		variantJobKey("aa01", meshjobs.QualityHigh):     {"variant:aa01.high", gateKeyTextures},
		"moda": {"moda"},
		meshjobs.JobKey("moda", meshjobs.QualityHigh): {"moda.high"},
		meshjobs.JobWeapons:                           {"weapons"},
	} {
		if got := gateKeysOf(job); !reflect.DeepEqual(got, want) {
			t.Errorf("gateKeysOf(%q) = %v, want %v", job, got, want)
		}
	}
}

// removalFixture is a host with a gate, one map with two matches on it and another map's match.
func removalFixture(t *testing.T) (*hostFixture, *fakeGate) {
	t.Helper()
	f := newHostFixture(t)
	f.seedMap("moda")
	f.seedMatch("aa01", "moda", texName(1))
	f.seedMatch("aa02", "moda", texName(1), texName(2))
	f.seedMatch("bb01", "modb", texName(3))
	g := newFakeGate()
	f.x.h.gate = g
	return f, g
}

// TestRemovalRefusedWhileAnotherProcessBuilds: a held key the removal needs is ErrBuilding, at
// once, with nothing removed, and the keys the removal had taken are given back.
func TestRemovalRefusedWhileAnotherProcessBuilds(t *testing.T) {
	for name, tc := range map[string]struct {
		hold   string
		remove func(*Host) (int64, error)
	}{
		"match, its own layer":        {"variant:aa01", func(x *Host) (int64, error) { return x.RemoveMatch("aa01") }},
		"match, its high layer":       {"variant:aa01.high", func(x *Host) (int64, error) { return x.RemoveMatch("aa01") }},
		"match, its map":              {"moda", func(x *Host) (int64, error) { return x.RemoveMatch("aa01") }},
		"match, its map in high":      {"moda.high", func(x *Host) (int64, error) { return x.RemoveMatch("aa01") }},
		"match, its replay re-decode": {"recode:aa01", func(x *Host) (int64, error) { return x.RemoveMatch("aa01") }},
		"map":                         {"moda", func(x *Host) (int64, error) { return x.RemoveMap("moda") }},
		"map, a layer of its match":   {"variant:aa02", func(x *Host) (int64, error) { return x.RemoveMap("moda") }},
	} {
		t.Run(name, func(t *testing.T) {
			f, g := removalFixture(t)
			release, ok := g.TryAcquire(tc.hold)
			if !ok {
				t.Fatal("setup: key not free")
			}
			defer release()
			freed, err := tc.remove(f.x)
			if !errors.Is(err, ErrBuilding) || freed != 0 {
				t.Fatalf("removal = %d, %v, want 0 and ErrBuilding", freed, err)
			}
			for _, p := range []string{variantPath(f.root, "aa01", "match.json"), variantPath(f.root, "aa02", "match.json"), f.texture(1)} {
				if !exists(p) {
					t.Errorf("%s was removed by a refused removal", p)
				}
			}
			if mesh, _ := f.root.MeshPath("moda", meshjobs.QualityStandard); !exists(mesh) {
				t.Error("the map was removed by a refused removal")
			}
			if len(g.waited) != 0 {
				t.Errorf("a removal waited on the gate for %v", g.waited)
			}
			g.mu.Lock()
			defer g.mu.Unlock()
			for key, held := range g.held {
				if held && key != tc.hold {
					t.Errorf("key %s left held by a refused removal", key)
				}
			}
		})
	}
}

// TestRemovalProceedsWhenOtherKeysAreHeld: a key that belongs to another unit does not stop the
// removal, which holds its keys while it runs and gives them back after.
func TestRemovalProceedsWhenOtherKeysAreHeld(t *testing.T) {
	f, g := removalFixture(t)
	release, _ := g.TryAcquire("modb")
	defer release()
	release2, _ := g.TryAcquire("variant:bb01")
	defer release2()
	if _, err := f.x.RemoveMatch("aa01"); err != nil {
		t.Fatal(err)
	}
	if exists(variantPath(f.root, "aa01", "match.json")) {
		t.Error("the match is still there")
	}
	for _, key := range []string{"variant:aa01", "variant:aa01.high", "moda", "moda.high", gateKeyTextures} {
		if g.isHeld(key) {
			t.Errorf("key %s still held after the removal", key)
		}
	}
	for _, want := range []string{"variant:aa01", "moda", gateKeyTextures} {
		if !contains(g.tried, want) {
			t.Errorf("the removal never tried key %s (tried %v)", want, g.tried)
		}
	}
}

// TestRemovalKeepsTexturesWhileTheDepotIsHeld: a layer being built elsewhere may be about to
// name any image of the depot, so a removal goes on but deletes none; a later one takes them.
func TestRemovalKeepsTexturesWhileTheDepotIsHeld(t *testing.T) {
	f, g := removalFixture(t)
	release, _ := g.TryAcquire(gateKeyTextures)
	if _, err := f.x.RemoveMatch("aa02"); err != nil {
		t.Fatal(err)
	}
	if exists(variantPath(f.root, "aa02", "match.json")) {
		t.Error("the match is still there")
	}
	if !exists(f.texture(2)) {
		t.Error("a depot image was deleted while another process builds a layer")
	}
	release()
	if _, err := f.x.RemoveMatch("aa01"); err != nil {
		t.Fatal(err)
	}
	if exists(f.texture(2)) || exists(f.texture(1)) {
		t.Error("the images no layer names any more were kept once the depot was free")
	}
}

// TestRemovalWithoutAGateIsUnchanged: no gate, no key asked, the removal works as before.
func TestRemovalWithoutAGateIsUnchanged(t *testing.T) {
	f := newHostFixture(t)
	f.seedMatch("aa01", "moda", texName(1))
	if f.x.h.gate != nil {
		t.Fatal("a host built without a gate has one")
	}
	if _, err := f.x.RemoveMatch("aa01"); err != nil {
		t.Fatal(err)
	}
	if exists(variantPath(f.root, "aa01", "match.json")) {
		t.Error("the match is still there")
	}
}

// TestStaleLibraryStaysWhileItsKeyIsHeld: another process is building the library, so this one
// does not set it aside; with the key free the stale library moves.
func TestStaleLibraryStaysWhileItsKeyIsHeld(t *testing.T) {
	t.Setenv(spartanpieces.EkurEnv, "")
	data := t.TempDir()
	ekurFixtureCmd(t, filepath.Join(data, "ekur"))
	dir := writeCoatingLibraryIndex(t, data, meshjobs.JobWeapons, "00000000")
	g := newFakeGate()
	release, _ := g.TryAcquire(meshjobs.JobWeapons)

	moveCoatingLibraryAsideIfStale(data, meshjobs.JobWeapons, g)
	if !exists(dir) || exists(dir+staleSuffix) {
		t.Fatal("the library was moved aside while another process holds its key")
	}
	release()
	moveCoatingLibraryAsideIfStale(data, meshjobs.JobWeapons, g)
	if exists(dir) || !exists(dir+staleSuffix) {
		t.Fatal("the stale library was not moved aside once its key was free")
	}
	if g.isHeld(meshjobs.JobWeapons) {
		t.Fatal("the key is still held after the move")
	}
}

// TestCurrentLibraryIsNotMovedAside: a library whose stamp is the current one stays, gate or not.
func TestCurrentLibraryIsNotMovedAside(t *testing.T) {
	t.Setenv(spartanpieces.EkurEnv, "")
	data := t.TempDir()
	ekur := filepath.Join(data, "ekur")
	ekurFixtureCmd(t, ekur)
	stamp, err := spartanpieces.EkurStamp(ekur)
	if err != nil {
		t.Fatal(err)
	}
	dir := writeCoatingLibraryIndex(t, data, meshjobs.JobWeapons, stamp)
	moveCoatingLibraryAsideIfStale(data, meshjobs.JobWeapons, newFakeGate())
	if !exists(dir) || exists(dir+staleSuffix) {
		t.Fatal("a current library was moved aside")
	}
}

// TestCoatingsSetupRunsUnderItsKey: the setup holds the ekur key while it runs.
func TestCoatingsSetupRunsUnderItsKey(t *testing.T) {
	f := newHostFixture(t)
	g := newFakeGate()
	h := f.x.h
	h.gate = g
	var heldDuring bool
	run := func(ctx context.Context, progress func(ekursetup.Stage)) error {
		heldDuring = g.isHeld(gateKeyEkur)
		return nil
	}
	if err := h.runGated(context.Background(), run, func(ekursetup.Stage) {}); err != nil {
		t.Fatal(err)
	}
	if !heldDuring || g.isHeld(gateKeyEkur) {
		t.Fatalf("held during the run = %v, held after = %v, want true and false", heldDuring, g.isHeld(gateKeyEkur))
	}
}

// TestCoatingsSetupWaitsThenAdoptsAnotherProcessExport: with the key held elsewhere the setup
// waits for it; when the other process has made a valid export meanwhile, nothing is exported.
func TestCoatingsSetupWaitsThenAdoptsAnotherProcessExport(t *testing.T) {
	t.Setenv(spartanpieces.EkurEnv, "")
	f := newHostFixture(t)
	g := newFakeGate()
	h := f.x.h
	h.gate = g
	release, _ := g.TryAcquire(gateKeyEkur)
	g.onWait = func() {
		ekurFixtureCmd(t, spartanpieces.DataEkurDir(f.root.Dir())) // the other process finishes
		release()
	}
	ran := false
	run := func(context.Context, func(ekursetup.Stage)) error { ran = true; return nil }
	if err := h.runGated(context.Background(), run, func(ekursetup.Stage) {}); err != nil {
		t.Fatal(err)
	}
	if ran {
		t.Fatal("the setup ran although another process had made a valid export")
	}
	if !contains(g.waited, gateKeyEkur) {
		t.Fatalf("the setup did not wait on the gate (waited %v)", g.waited)
	}
	if g.isHeld(gateKeyEkur) {
		t.Fatal("the key is still held")
	}
}

// TestCoatingsSetupWaitsThenRunsWhenNoExportAppeared: the other process failed, so this one runs.
func TestCoatingsSetupWaitsThenRunsWhenNoExportAppeared(t *testing.T) {
	t.Setenv(spartanpieces.EkurEnv, "")
	f := newHostFixture(t)
	g := newFakeGate()
	h := f.x.h
	h.gate = g
	release, _ := g.TryAcquire(gateKeyEkur)
	g.onWait = release
	ran := false
	run := func(context.Context, func(ekursetup.Stage)) error { ran = true; return nil }
	if err := h.runGated(context.Background(), run, func(ekursetup.Stage) {}); err != nil || !ran {
		t.Fatalf("runGated = %v, ran %v, want the setup to run", err, ran)
	}
}

// TestCoatingsSetupGateError: a gate that cannot be waited on (context over) fails the setup
// without running it.
func TestCoatingsSetupGateError(t *testing.T) {
	f := newHostFixture(t)
	g := newFakeGate()
	h := f.x.h
	h.gate = g
	release, _ := g.TryAcquire(gateKeyEkur)
	defer release()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := h.runGated(ctx, func(context.Context, func(ekursetup.Stage)) error {
		t.Fatal("ran without the key")
		return nil
	}, func(ekursetup.Stage) {})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want the cancellation", err)
	}
}

// TestRealignLibraryRunsUnderItsKey: the realignment of a library takes the library's key, waits
// for it when another process holds it, and gives it back. With the key held elsewhere, a pass
// the other process finished meanwhile (its marker is there) is not made again.
func TestRealignLibraryRunsUnderItsKey(t *testing.T) {
	data := t.TempDir()
	dir := filepath.Join(data, coatingLibraryDirs[meshjobs.JobFirstPerson])
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(dir, texcompress.RealignedMarker)

	g := newFakeGate()
	realignLibrary(context.Background(), data, meshjobs.JobFirstPerson, g)
	if !contains(g.waited, meshjobs.JobFirstPerson) || g.isHeld(meshjobs.JobFirstPerson) {
		t.Fatalf("key taken %v, held after the pass %v, want taken and given back", g.waited, g.isHeld(meshjobs.JobFirstPerson))
	}
	if !exists(marker) {
		t.Fatal("a pass with the key free did not mark the folder")
	}

	// Another process holds the key and finishes the pass while this one waits.
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	g2 := newFakeGate()
	release, _ := g2.TryAcquire(meshjobs.JobFirstPerson)
	g2.onWait = func() {
		if err := os.WriteFile(marker, []byte("written by the other process"), 0o644); err != nil {
			t.Error(err)
		}
		release()
	}
	realignLibrary(context.Background(), data, meshjobs.JobFirstPerson, g2)
	if got, _ := os.ReadFile(marker); string(got) != "written by the other process" {
		t.Fatalf("the pass was made again after another process had done it: marker %q", got)
	}
	if g2.isHeld(meshjobs.JobFirstPerson) {
		t.Fatal("the key is still held")
	}

	// No gate: as before.
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	realignLibrary(context.Background(), data, meshjobs.JobFirstPerson, nil)
	if !exists(marker) {
		t.Fatal("a pass without a gate did not mark the folder")
	}
}

// TestRealignLibraryGateError: when the key cannot be had the pass is not made.
func TestRealignLibraryGateError(t *testing.T) {
	data := t.TempDir()
	dir := filepath.Join(data, coatingLibraryDirs[meshjobs.JobWeapons])
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	g := newFakeGate()
	release, _ := g.TryAcquire(meshjobs.JobWeapons)
	defer release()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	realignLibrary(ctx, data, meshjobs.JobWeapons, g)
	if exists(filepath.Join(dir, texcompress.RealignedMarker)) {
		t.Fatal("the folder was realigned without the key")
	}
}
