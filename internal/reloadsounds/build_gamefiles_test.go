// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package reloadsounds

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
)

// TestBuildFromTheInstalledGame extracts the reloads of the installed game: the magazine weapons
// have one, the battery weapons (they vent) and the melee weapons have none, and every take the
// manifest lists is an Ogg file.
func TestBuildFromTheInstalledGame(t *testing.T) {
	ctx := context.Background()
	root, module, err := firstperson.ResolveModule(ctx, firstperson.Options{})
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	dir := t.TempDir()
	if keep := os.Getenv("RELOADS_OUT"); keep != "" {
		dir = keep // keeps the takes, to listen to or measure
	}
	res, err := Build(ctx, Options{GameRoot: root, Module: module, OutDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	// Version 8: every hit and kill take names its output bus (the Hit detection slider's walk
	// starts there); the buses found are logged for the lead to check against mix.json.
	hitBuses := map[string]int{}
	for _, h := range res.Manifest.Hits {
		for _, ts := range [][]HitTake{h.Hit, h.Kill, h.HeadshotKill, h.FriendlyHit, h.ShieldBreak} {
			for _, tk := range ts {
				hitBuses[tk.Bus]++
			}
		}
	}
	t.Logf("hit take buses: %v", hitBuses)
	if hitBuses[""] > 0 {
		t.Errorf("%d hit takes without a bus", hitBuses[""])
	}
	for _, w := range []string{"2b1824d5", "6acdc44d", "0a1992bc", "48c19d2d", "f408190f"} { // BR75, bandit, S7, MA40, sidekick
		r, ok := res.Manifest.Weapons[w]["combat"]
		if !ok || len(r.Sounds) == 0 || r.DurationMs <= 0 {
			t.Errorf("%s: no standing reload (%+v)", w, r)
		}
	}
	for _, w := range []string{"c3542946", "30484ea6", "c30d87c7", "daf193c7", "4ff3937e"} { // plasma pistol, pulse carbine, ravager, stalker, sword
		if _, ok := res.Manifest.Weapons[w]; ok {
			t.Errorf("%s has a reload", w)
		}
		if !slices.Contains(res.Silent[SilentNoAnimation], w) {
			t.Errorf("%s is not silent for want of a reload animation", w)
		}
	}
	// The shooter's sounds (hits.go), as the infinite-library's `libtool sound` reads them: the BR75's
	// hit tick two takes, the MA40's five, and one kill confirm media (3a70f021) for both.
	medias := func(ts []HitTake) []uint32 {
		var out []uint32
		for _, t := range ts {
			out = append(out, t.Media)
		}
		slices.Sort(out)
		return out
	}
	t.Logf("hit sounds for %d weapons; layout skipped: %v", len(res.Manifest.Hits), res.Silent[SkippedHitsLayout])
	t.Logf("hit media missing: %v; loops: %v", res.Silent[SkippedHitsMedia], res.Silent[SkippedHitsLoop])
	// v10: the sights' zoom sounds (zoom.go), as `libtool tag` reads them (infinite-library
	// docs/research/scope-zoom.md "Zoom sounds"): the S7 in f8a04fd6 (5x) and df054b96 (10x), out
	// df67450c on both; the Bandit's and BR75's sights in 33d4dfaa, out f1cf674e.
	t.Logf("zoom sounds for %d weapons; layout skipped: %v", len(res.Manifest.Zoom), res.Silent[SkippedZoomLayout])
	pair := 0
	for w, z := range res.Manifest.Zoom {
		for i, lv := range z.Levels {
			t.Logf("zoom %s level %d: in %s %v out %s %v", w, i+1, lv.InSound, medias(lv.In), lv.OutSound, medias(lv.Out))
		}
		if len(z.Levels) == 1 && z.Levels[0].InSound == "33d4dfaa" && z.Levels[0].OutSound == "f1cf674e" &&
			len(z.Levels[0].In) > 0 && len(z.Levels[0].Out) > 0 {
			pair++
		}
	}
	if s7 := res.Manifest.Zoom["0a1992bc"]; len(s7.Levels) != 2 ||
		s7.Levels[0].InSound != "f8a04fd6" || s7.Levels[1].InSound != "df054b96" ||
		s7.Levels[0].OutSound != "df67450c" || s7.Levels[1].OutSound != "df67450c" ||
		len(s7.Levels[0].In) == 0 || len(s7.Levels[1].In) == 0 || len(s7.Levels[0].Out) == 0 {
		t.Errorf("S7 zoom sounds %+v", s7)
	}
	if pair < 2 {
		t.Errorf("%d weapons with the Bandit/BR75 zoom pair 33d4dfaa/f1cf674e and takes, want at least 2", pair)
	}
	// The start delays are the Library's Sound Stage picks (the summed InitialDelay of the media's
	// node chain): BR75 hit 260 ms, kill 150 ms; MA40 hit 90 ms, kill 100 ms.
	delays := func(ts []HitTake) []int {
		var out []int
		for _, t := range ts {
			if !slices.Contains(out, t.DelayMs) {
				out = append(out, t.DelayMs)
			}
		}
		return out
	}
	for _, c := range []struct {
		weap          string
		hits          []uint32
		hitMs, killMs int
	}{{"2b1824d5", []uint32{0x1c4af2f8, 0x39cf0506}, 260, 150}, {"48c19d2d", []uint32{0x0ff47b33, 0x25cec4bc, 0x261edf01, 0x3207542d, 0x345bd76e}, 90, 100}} {
		h0 := res.Manifest.Hits[c.weap]
		if got := delays(h0.Hit); !slices.Equal(got, []int{c.hitMs}) {
			t.Errorf("%s hit delays %v, want [%d]", c.weap, got, c.hitMs)
		}
		if got := delays(h0.Kill); !slices.Equal(got, []int{c.killMs}) {
			t.Errorf("%s kill delays %v, want [%d]", c.weap, got, c.killMs)
		}
		if got := delays(h0.HeadshotKill); !slices.Equal(got, []int{c.killMs}) {
			t.Errorf("%s headshot kill delays %v, want [%d]", c.weap, got, c.killMs)
		}
		h := res.Manifest.Hits[c.weap]
		if got := medias(h.Hit); !slices.Equal(got, c.hits) {
			t.Errorf("%s hit takes %x, want %x", c.weap, got, c.hits)
		}
		if got := medias(h.Kill); !slices.Equal(got, []uint32{0x3a70f021}) {
			t.Errorf("%s kill takes %x", c.weap, got)
		}
		if got := medias(h.HeadshotKill); !slices.Equal(got, []uint32{0x3a70f021}) {
			t.Errorf("%s headshot kill takes %x", c.weap, got)
		}
		// v5: the shield break (one sandbox media, 1773138b; MA40 160 ms after the hit, the Sound
		// Stage's pick) and the friendly hit (2dde1ea3), as `libtool sound` reads them.
		if got := medias(h.ShieldBreak); !slices.Equal(got, []uint32{0x1773138b}) {
			t.Errorf("%s shield break takes %x", c.weap, got)
		}
		if got := medias(h.FriendlyHit); !slices.Equal(got, []uint32{0x2dde1ea3}) {
			t.Errorf("%s friendly hit takes %x", c.weap, got)
		}
		t.Logf("%s: hit %v kill %v headshot %v shield %v friendly %v", c.weap, h.Hit, h.Kill, h.HeadshotKill, h.ShieldBreak, h.FriendlyHit)
	}
	ventKeys := make([]string, 0, len(res.Manifest.Vents))
	for w := range res.Manifest.Vents {
		ventKeys = append(ventKeys, w)
	}
	slices.Sort(ventKeys)
	t.Logf("vent entries: %v", ventKeys)
	for _, w := range ventKeys {
		if _, ok := res.Manifest.Weapons[w]; ok {
			t.Errorf("%s has both a reload and a vent", w)
		}
	}
	// The heat weapons vent: the standing vent of each has an enter and an exit with takes, and
	// a loop the game posts no sound on.
	for _, w := range []string{"daf193c7", "c3542946", "30484ea6", "c30d87c7"} { // stalker, plasma pistol, pulse carbine, ravager
		v, ok := res.Manifest.Vents[w]["combat"]
		if !ok {
			t.Errorf("%s: no standing vent (%+v)", w, res.Manifest.Vents[w])
			continue
		}
		if len(v.Enter.Sounds) == 0 || v.Enter.DurationMs <= 0 {
			t.Errorf("%s: vent enter has no sound (%+v)", w, v.Enter)
		}
		if len(v.Exit.Sounds) == 0 || v.Exit.DurationMs <= 0 {
			t.Errorf("%s: vent exit has no sound (%+v)", w, v.Exit)
		}
		if len(v.Loop.Sounds) != 0 {
			t.Errorf("%s: vent loop posts sounds in the installed game (%d)", w, len(v.Loop.Sounds))
		}
	}
	takeOk := func(w, what string, tk Take) {
		raw, err := os.ReadFile(filepath.Join(dir, tk.File))
		if err != nil || !bytes.HasPrefix(raw, []byte("OggS")) || tk.DurationMs <= 0 {
			t.Errorf("%s: %s take %s (%d ms): %v", w, what, tk.File, tk.DurationMs, err)
		}
	}
	for w, stances := range res.Manifest.Weapons {
		for _, r := range stances {
			for _, s := range r.Sounds {
				for _, tk := range s.Takes {
					takeOk(w, "reload", tk)
				}
			}
		}
	}
	for w, stances := range res.Manifest.Vents {
		for _, v := range stances {
			for _, c := range []VentClip{v.Enter, v.Loop, v.Exit} {
				for _, s := range c.Sounds {
					for _, tk := range s.Takes {
						takeOk(w, "vent", tk)
					}
				}
			}
		}
	}
}
