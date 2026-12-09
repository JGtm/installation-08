// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package footstepsounds

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
)

// TestBuildFromTheInstalledGame extracts the foot and movement sounds of the installed game:
// every table entry the game has gets takes, every take the manifest lists is an Ogg file, and
// nothing in the table is left missing or silent.
func TestBuildFromTheInstalledGame(t *testing.T) {
	ctx := context.Background()
	root, module, err := firstperson.ResolveModule(ctx, firstperson.Options{})
	if err != nil {
		t.Skipf("no installed game: %v", err)
	}
	dir := t.TempDir()
	if d := os.Getenv("FOOTSTEP_BUILD_DIR"); d != "" {
		dir = d // keep the takes for a listen or a level measurement
	}
	res, err := Build(ctx, Options{GameRoot: root, Module: module, OutDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Silent[SkippedTagMissing]) > 0 {
		t.Errorf("tags the module index has not: %v", res.Silent[SkippedTagMissing])
	}
	for reason, names := range res.Silent {
		if reason != SkippedTagMissing && reason != ShotNone && reason != ShotAmbiguous && reason != ShotLoopUnreadable && reason != SkippedMediaMissing && reason != FlybyNone && reason != ShotStaiLooping && len(names) > 0 {
			t.Errorf("silent for %s: %v", reason, names)
		}
	}
	// The weapon shots: the Bandit's is three layers of five takes; every shot is found or named.
	if s := res.Manifest.Shots["hinf_bandit"]; len(s.Layers) != 3 || len(s.Takes) != 15 {
		t.Errorf("bandit shot: %d layers, %d takes", len(s.Layers), len(s.Takes))
	}
	// The Bandit's first-person shot: 30 stereo takes, a thump and a click, none with a falloff.
	// The 30 are the acoustic_space_type switch 19cf2457 (version 17): five branches by value,
	// the default exterioropen d44dad57 (the value lists are the Library's, 2026-12-07).
	if s := res.Manifest.ShotsFirstPerson["hinf_bandit"]; len(s.Layers) != 3 || len(s.Takes) != 32 {
		t.Errorf("bandit first-person shot: %d layers, %d takes", len(s.Layers), len(s.Takes))
	} else {
		for _, tk := range s.Takes {
			if tk.Falloff != "" {
				t.Errorf("bandit first-person take %s has falloff %s", tk.File, tk.Falloff)
			}
		}
		var sp *SpaceLayer
		for _, l := range s.Spaces {
			if l != nil {
				sp = l
			}
		}
		wantValues := [][]string{{"09c1d050"}, {"1542dac0", "75c5a7a8", "89c28a2f", "d44dad57"}, {"41340480"}, {"43c34786"}, {"4a695f35", "dcfff122"}}
		if sp == nil || sp.Default != "d44dad57" || len(sp.Branches) != len(wantValues) {
			t.Errorf("bandit first-person space switch: %+v", sp)
		} else {
			n := 0
			for i, br := range sp.Branches {
				n += len(br.Takes)
				if fmt.Sprint(br.Values) != fmt.Sprint(wantValues[i]) {
					t.Errorf("bandit first-person branch %d values %v, want %v", i, br.Values, wantValues[i])
				}
				t.Logf("bandit first-person branch %v: %d takes", br.Values, len(br.Takes))
			}
			if n != 30 {
				t.Errorf("bandit first-person branches hold %d takes, want 30", n)
			}
		}
	}
	if in := res.Manifest.Intro; in == nil || in.DurationMs != 16000 {
		t.Errorf("intro theme: %+v", in)
	}
	// The first-person Bandit chain leaves the game-defined aux sends off (root 280705ab, aux 0):
	// dry, no send at all.
	if s := res.Manifest.ShotsFirstPerson["hinf_bandit"]; len(s.Takes) > 0 && s.Takes[0].ReverbDB != nil {
		t.Errorf("bandit first-person shot sends %.1f dB to the reverb, want dry", *s.Takes[0].ReverbDB)
	}
	// The Bandit's first-person click layer (sound 10e48503) follows weapon_clipcount (version 18).
	clip := false
	for _, rs := range res.Manifest.ShotsFirstPerson["hinf_bandit"].RTPCs {
		for _, r := range rs {
			clip = clip || (r.RTPC == "weapon_clipcount" && r.On == "10e48503" && r.Param == "volume")
		}
	}
	if !clip {
		t.Errorf("bandit first-person click layer carries no weapon_clipcount volume curve: %+v", res.Manifest.ShotsFirstPerson["hinf_bandit"].RTPCs)
	}
	for key, s := range res.Manifest.ShotsFirstPerson {
		for li, rs := range s.RTPCs {
			for _, r := range rs {
				t.Logf("first-person rtpc %s layer %d: %s %s on %s -> %s scaling %d %v", key, li, r.RTPCID, r.RTPC, r.On, r.Param, r.Scaling, r.Points)
			}
		}
	}
	for key, s := range res.Manifest.Shots {
		for _, tk := range s.Takes {
			if _, ok := res.Manifest.Falloffs[tk.Falloff]; !ok {
				t.Errorf("shot %s: take %s names falloff %q", key, tk.File, tk.Falloff)
			}
		}
		t.Logf("shot %s: %d layers, %d takes", key, len(s.Layers), len(s.Takes))
	}
	t.Logf("no shot: %v; ambiguous: %v", res.Silent[ShotNone], res.Silent[ShotAmbiguous])
	// Sound Tails (version 22, shots_stai.go): the Bandit's and the S7's fire snd! name a stai of
	// one-shot tails (Library: Bandit 781c84c6 -> stai 1796339e [0] 048492f2, S7 ee216767 -> stai
	// 674bcb21 [0] 4a70e9b4).
	for key, want := range map[string]string{"hinf_bandit": "048492f2", "hinf_s7_sniper": "4a70e9b4"} {
		if got := res.Manifest.ShotsStai[key]["0"]; got != want {
			t.Errorf("%s stai entry 0 = %q, want %s", key, got, want)
		}
	}
	t.Logf("shots with a stai: %d (charged %d), tail sounds %d (first person %d); looping stai: %v", len(res.Manifest.ShotsStai), len(res.Manifest.ShotsChargedStai), len(res.Manifest.StaiTails), len(res.Manifest.StaiTailsFirstPerson), res.Silent[ShotStaiLooping])
	for _, key := range []string{"hinf_bandit", "hinf_s7_sniper"} {
		for idx, tail := range res.Manifest.ShotsStai[key] {
			for name, set := range map[string]map[string]Footstep{"3p": res.Manifest.StaiTails, "1p": res.Manifest.StaiTailsFirstPerson} {
				f, ok := set[tail]
				if !ok {
					continue
				}
				tk := f.Takes[0]
				bus := 0.0
				if tk.BusDB != nil {
					bus = *tk.BusDB
				}
				t.Logf("%s stai[%s] %s %s: %d layers %d takes, media %08x %d ms gain %.1f dB bus %+.1f dB falloff %q radius %.0f", key, idx, tail, name, len(f.Layers), len(f.Takes), tk.Media, tk.DurationMs, tk.GainDB, bus, tk.Falloff, f.MaxRadius)
			}
		}
	}
	// The flybys: every one found has takes with a known falloff (flybys.go).
	for key, s := range res.Manifest.Flybys {
		for _, tk := range s.Takes {
			if tk.Falloff != "" {
				if _, ok := res.Manifest.Falloffs[tk.Falloff]; !ok {
					t.Errorf("flyby %s: take %s names falloff %q", key, tk.File, tk.Falloff)
				}
			}
		}
		t.Logf("flyby %s: %d layers, %d takes, first %+v", key, len(s.Layers), len(s.Takes), s.Takes[0])
	}
	t.Logf("flybys %d; none: %v", len(res.Manifest.Flybys), res.Silent[FlybyNone])
	for surface, actions := range res.Manifest.Feet {
		for action, f := range actions {
			if len(f.Takes) == 0 {
				t.Errorf("%s/%s: no takes", surface, action)
			}
		}
	}
	for action, f := range res.Manifest.Movement {
		if len(f.Takes) == 0 {
			t.Errorf("movement/%s: no takes", action)
		}
	}
	// summary for the RESULT: files, bytes, and per entry the take count and duration range.
	surfaces := make([]string, 0, len(res.Manifest.Feet))
	for surface := range res.Manifest.Feet {
		surfaces = append(surfaces, surface)
	}
	sort.Strings(surfaces)
	var lines []string
	for _, surface := range surfaces {
		actions := res.Manifest.Feet[surface]
		names := make([]string, 0, len(actions))
		for action := range actions {
			names = append(names, action)
		}
		sort.Strings(names)
		var parts []string
		for _, action := range names {
			f := actions[action]
			min, max := 1<<30, 0
			for _, tk := range f.Takes {
				if tk.DurationMs < min {
					min = tk.DurationMs
				}
				if tk.DurationMs > max {
					max = tk.DurationMs
				}
			}
			if max == 0 {
				min = 0
			}
			parts = append(parts, fmt.Sprintf("%s:%d[%d-%d]", action, len(f.Takes), min, max))
		}
		lines = append(lines, surface+" "+strings.Join(parts, " "))
	}
	for action, f := range res.Manifest.Movement {
		min, max := 1<<30, 0
		for _, tk := range f.Takes {
			if tk.DurationMs < min {
				min = tk.DurationMs
			}
			if tk.DurationMs > max {
				max = tk.DurationMs
			}
		}
		if max == 0 {
			min = 0
		}
		lines = append(lines, fmt.Sprintf("movement %s:%d[%d-%d]", action, len(f.Takes), min, max))
	}
	t.Logf("extracted %d files, %d bytes\n%s", res.Files, res.Bytes, strings.Join(lines, "\n"))

	// Every take carries the game's authored volume (all below 0 dB on the foot steps) and names a
	// falloff the manifest has, silent at its end.
	check := func(name string, tk Take) {
		f, ok := res.Manifest.Falloffs[tk.Falloff]
		if !ok || len(f.Volume) < 2 {
			t.Errorf("%s: take %s names falloff %q", name, tk.File, tk.Falloff)
		} else if last := f.Volume[len(f.Volume)-1]; last[1] > -0.99 {
			t.Errorf("%s: falloff %s ends at %v, not silent", name, tk.Falloff, last)
		}
		// The grenade throw foley (movement/throw_foley_f0b) genuinely authors +16.0 dB at the
		// node level: sound node (+3.0 dB) -> random container 02a2d6ba (+23.0 dB) -> 10e8aa29
		// (+0.0) -> 21a49c28 (-15.0) -> 3b250378 (+5.0) -> 1ab95611 (+0.0) = +16.0 dB, confirmed
		// two independent ways on the same bank (internal/wwise.BusPath here and the Library's
		// mapextractor.SoundBusPath via `libtool sound 272a6f97`, 2026-12-07). It is not a
		// parsing bug; widen only this action's upper bound.
		upper := 0.0
		if name == "movement/"+throwFoley0B {
			upper = 16.1
		}
		// The bound is on the authored volume: GainDB without the take's loudness normalization
		// (version 23), which a run takes up by about +7 dB.
		if authored := tk.GainDB - tk.NormalizeDB; authored >= upper || authored < -40 {
			t.Errorf("%s: take %s at %.1f dB", name, tk.File, tk.GainDB)
		}
	}
	for surface, actions := range res.Manifest.Feet {
		for action, f := range actions {
			for _, tk := range f.Takes {
				check(surface+"/"+action, tk)
			}
		}
	}
	for action, f := range res.Manifest.Movement {
		for _, tk := range f.Takes {
			check("movement/"+action, tk)
		}
	}
	t.Logf("%d falloffs", len(res.Manifest.Falloffs))
	if out := os.Getenv("FOOTSTEP_MANIFEST_OUT"); out != "" {
		raw, _ := os.ReadFile(filepath.Join(dir, ManifestName))
		_ = os.WriteFile(out, raw, 0o644)
	}

	for surface, actions := range res.Manifest.Feet {
		for action, f := range actions {
			for _, tk := range f.Takes {
				raw, err := os.ReadFile(filepath.Join(dir, tk.File))
				if err != nil || !bytes.HasPrefix(raw, []byte("OggS")) || tk.DurationMs <= 0 {
					t.Errorf("%s/%s: take %s (%d ms): %v", surface, action, tk.File, tk.DurationMs, err)
				}
			}
		}
	}
}
