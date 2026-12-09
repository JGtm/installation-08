// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package vehiclesounds

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
)

// TestBuildFromTheInstalledGame enumerates and extracts every vehicle gun of the installed game,
// and prints what resolved, what was silent (and why), and what extracted, for the report.
func TestBuildFromTheInstalledGame(t *testing.T) {
	ctx := context.Background()
	root, module, err := firstperson.ResolveModule(ctx, firstperson.Options{})
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	dir := t.TempDir()
	if d := os.Getenv("VEHICLESOUNDS_BUILD_DIR"); d != "" {
		dir = d
	}
	gm, err := openGame(Options{GameRoot: root, Module: module})
	if err != nil {
		t.Fatal(err)
	}
	weapons, err := vehicleGunWeapons(gm)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("vehicle guns found (every vehi tag's direct weap deps): %d: %08x", len(weapons), weapons)
	if err := gm.Close(); err != nil {
		t.Fatal(err)
	}

	res, err := Build(ctx, Options{GameRoot: root, Module: module, OutDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("extracted %d guns, %d destruction effects, %d vehicle engines, %d files, %d bytes", len(res.Manifest.Shots), len(res.Manifest.Destruction), len(res.Manifest.VehicleEngines), res.Files, res.Bytes)
	for key := range res.Manifest.Shots {
		t.Logf("  manifest shot: %s", key)
	}
	for key := range res.Manifest.Destruction {
		t.Logf("  manifest destruction: %s", key)
	}
	for reason, ids := range res.Silent {
		t.Logf("  silent (%s): %v", reason, ids)
	}

	// Version 7: the nine vehicles the Library confirmed each have their own engine loop
	// (docs/research/vehicle-engine-sound.md, vehi ids from its table), with at least one layer of
	// media for both the player and the non-player event. The Warthog's lsnd is the one
	// `libtool about 7354477c` names ("lsnd of Warthog", the xong's Looping Sound node).
	//
	// Version 8: the four graphs with a second Looping Sound node (Ghost and Banshee "Boost Loop",
	// Wraith "Mortar Pitch Loop", Chopper "Wheel Loop") resolve through engineLoopOfGraph; each row
	// must be one of the lsnd that vehicle's xong names (vehicleEngineLoops uses a row only then).
	for vehi, lsnd := range engineLoopOfGraph {
		key := fmt.Sprintf("%08x", vehi)
		if ve, ok := res.Manifest.VehicleEngines[key]; !ok || ve.Lsnd != fmt.Sprintf("%08x", lsnd) {
			t.Errorf("vehi %s: engine lsnd %+v, want %08x (not among its xong's lsnd?)", key, ve.Lsnd, lsnd)
		}
	}
	nine := map[string]string{
		"00002705": "Warthog", "000025aa": "Mongoose", "0000d3db": "Scorpion", "b65b3b4a": "Wasp",
		"0000254b": "Falcon", "0000d3dc": "Ghost", "00002706": "Wraith", "000026ed": "Banshee",
		"002ba902": "Chopper",
	}
	for vehi, name := range nine {
		ve, ok := res.Manifest.VehicleEngines[vehi]
		if !ok {
			t.Errorf("%s %s: no vehicle engine", name, vehi)
			continue
		}
		for _, v := range []struct {
			who string
			v   *EngineVoice2
		}{{"player", ve.Player}, {"nonPlayer", ve.NonPlayer}} {
			if v.v == nil || len(v.v.Layers) == 0 {
				t.Errorf("%s %s lsnd %s: %s event has no layer", name, vehi, ve.Lsnd, v.who)
				continue
			}
			rtpcs := map[string]bool{}
			for _, l := range v.v.Layers {
				for _, r := range l.RTPCs {
					rtpcs[r.RTPC+"/"+r.RTPCID] = true
				}
			}
			t.Logf("  %s %s lsnd %s %s event %s: %d layers, %d skipped, rtpcs %v", name, vehi, ve.Lsnd, v.who, v.v.Event, len(v.v.Layers), len(v.v.Skipped), keys(rtpcs))
		}
		// Version 10: every vehicle's eng_start / eng_stop one-shot, the engineOneShotsOf row (used
		// only when the vehi's xong names both), each with media on both events.
		var id uint32
		_, _ = fmt.Sscanf(vehi, "%08x", &id)
		row := engineOneShotsOf[id]
		for i, o := range []*EngineOneShot{ve.Start, ve.Stop} {
			want := fmt.Sprintf("%08x", row[i])
			if o == nil || o.Snd != want {
				t.Errorf("%s %s: one-shot %d = %+v, want snd! %s (not among its xong's snd!?)", name, vehi, i, o, want)
				continue
			}
			for _, v := range []*EngineVoice2{o.Player, o.NonPlayer} {
				if !hasLayers(v) {
					t.Errorf("%s %s one-shot %s: an event has no layer (%+v)", name, vehi, o.Snd, v)
					continue
				}
				t.Logf("  %s one-shot %s event %s: %d layers, %d takes in the first", name, o.Snd, v.Event, len(v.Layers), len(v.Layers[0].Takes))
			}
		}
	}
	// Version 11: the Brute Chopper's Wheel Loop, with media on its third-person event.
	if w := res.Manifest.VehicleEngines["002ba902"].Wheel; w == nil || w.Lsnd != "bb79d6bf" || !hasLayers(w.NonPlayer) {
		t.Errorf("Chopper wheel loop = %+v, want lsnd bb79d6bf with a non-player layer", w)
	} else {
		t.Logf("  Chopper wheel lsnd %s: nonPlayer %d layers, player %v", w.Lsnd, len(w.NonPlayer.Layers), hasLayers(w.Player))
	}
	if w := res.Manifest.VehicleEngines["00002705"]; w.Lsnd != "7354477c" {
		t.Errorf("Warthog engine lsnd = %q, want 7354477c", w.Lsnd)
	}
	if w := res.Manifest.VehicleEngines["00002705"]; w.Player != nil && len(w.Player.Layers) > 0 {
		raw, _ := json.Marshal(w.Player.Layers[0])
		t.Logf("  Warthog player layer 0: %s", raw)
	}
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

func keys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
