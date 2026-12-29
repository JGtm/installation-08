// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package uisounds

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"

	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

// TestBuildFromTheInstalledGame extracts the interface sounds of the installed game: every sound
// is there as an Ogg file, each named media is the one taken, the countdown tick lasts a fraction
// of a second and the shield loops their measured length.
func TestBuildFromTheInstalledGame(t *testing.T) {
	root, err := himap.DeployRoot()
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	dir := t.TempDir()
	res, err := Build(context.Background(), Options{DeployRoot: root, OutDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Missing) != 0 {
		t.Fatalf("missing %v", res.Missing)
	}
	for _, s := range Sounds {
		take := res.Manifest.Sounds[s.Stem]
		if s.Media != 0 && take.Media != s.Media {
			t.Errorf("%s: media %d, want %d", s.Stem, take.Media, s.Media)
		}
		raw, err := os.ReadFile(filepath.Join(dir, take.File))
		if err != nil || !bytes.HasPrefix(raw, []byte("OggS")) || take.DurationMs <= 0 {
			t.Errorf("%s: %+v is not an Ogg file (%v)", s.Stem, take, err)
		}
		t.Logf("%s: media %d, %d ms, %d bytes", s.Stem, take.Media, take.DurationMs, len(raw))
	}
	within := func(stem string, lo, hi int) {
		if d := res.Manifest.Sounds[stem].DurationMs; d < lo || d > hi {
			t.Errorf("%s: %d ms, want %d..%d", stem, d, lo, hi)
		}
	}
	within("ui_countdown_tick", 1, 3000)
	within("shield_low_loop", 780, 870)        // 4 beeps
	within("shield_depleted_loop", 2250, 2350) // 12 beeps
	within("shield_break", 3200, 3300)
	within("shield_full", 1000, 1100)
	within("health_recharge_start", 150, 175)
	within("health_recharge_loop", 650, 680)
	within("health_recharge_tail", 860, 885)
	within("health_recharge_tail_layer", 650, 675)
}

// TestHealthRechargeLevels reads the levels of the health's recharge from the installed bank: the
// viewer's constants (web: healthSound.ts, HEALTH_SOUND_DB) are these.
func TestHealthRechargeLevels(t *testing.T) {
	root, err := himap.DeployRoot()
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	id := wwise.ID(SpartanBank)
	banks, err := findBanks(filepath.Join(root, "pc", "globals"), map[uint32]bool{id: true})
	if err != nil || banks[id] == nil {
		t.Fatalf("bank %08x: %v", id, err)
	}
	want := map[string]float64{"health_recharge_start": -19, "health_recharge_loop": -34, "health_recharge_tail": -17, "health_recharge_tail_layer": -18}
	for _, s := range Sounds {
		db, ok := want[s.Stem]
		if !ok {
			continue
		}
		delete(want, s.Stem)
		if got := banks[id].EventMediaMix(wwise.ID(s.Event))[s.Media].Path.NodeDB; got != db {
			t.Errorf("%s: %.2f dB, want %.2f", s.Stem, got, db)
		}
	}
	if len(want) != 0 {
		t.Errorf("no sound for %v", want)
	}
}
