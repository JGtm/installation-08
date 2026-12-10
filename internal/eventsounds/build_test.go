// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package eventsounds

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestBuildWithoutTheGame — an install without any of the wanted banks is not an error: the
// manifest is written, current, with every sound missing (the viewer falls back to the embedded
// file).
func TestBuildWithoutTheGame(t *testing.T) {
	out := t.TempDir()
	res, err := Build(context.Background(), Options{GameRoot: t.TempDir(), OutDir: out})
	if err != nil {
		t.Fatal(err)
	}
	if res.Files != 0 || len(res.Missing) != len(Sounds) {
		t.Fatalf("files %d missing %v", res.Files, res.Missing)
	}
	if built, stale := ManifestStatus(out); !built || stale {
		t.Fatalf("built %v stale %v", built, stale)
	}
}

// TestManifestStatus — absent and unreadable manifests are not built; an older version is stale.
func TestManifestStatus(t *testing.T) {
	dir := t.TempDir()
	if built, _ := ManifestStatus(dir); built {
		t.Fatal("built without a manifest")
	}
	write := func(body string) {
		if err := os.WriteFile(filepath.Join(dir, ManifestName), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("{")
	if built, _ := ManifestStatus(dir); built {
		t.Fatal("built from an unreadable manifest")
	}
	raw, _ := json.Marshal(map[string]any{"version": ManifestVersion - 1})
	write(string(raw))
	if built, stale := ManifestStatus(dir); !built || !stale {
		t.Fatalf("older version: built %v stale %v", built, stale)
	}
}

// TestSoundsAreWellFormed — every sound names exactly one bank source, a bare stem (servable as
// a file name), and a stem used once: a second sound on the same stem, or a variant count that
// would collide with another stem's own _v2/_v3 file, would silently overwrite a file.
func TestSoundsAreWellFormed(t *testing.T) {
	seen := map[string]bool{}
	for _, s := range Sounds {
		if s.Stem == "" || filepath.Base(s.Stem) != s.Stem {
			t.Errorf("bad stem %+v", s)
		}
		if len(s.Layers) > 0 {
			for i, l := range s.Layers {
				if (l.Tag == 0) == (l.Name == "") {
					t.Errorf("%s: layer %d: want exactly one of Tag, Name", s.Stem, i)
				}
				// A layer names an event, or one node of the bank read directly (Layer.Node).
				if l.Event == 0 && l.Node == 0 {
					t.Errorf("%s: layer %d: no event and no node", s.Stem, i)
				}
			}
			if seen[s.Stem] {
				t.Errorf("stem %q used twice", s.Stem)
			}
			seen[s.Stem] = true
			continue
		}
		if (s.Tag == 0) == (s.Name == "") {
			t.Errorf("%s: want exactly one of Tag, Name", s.Stem)
		}
		if s.MediaOnly != 0 {
			if s.Event != 0 {
				t.Errorf("%s: MediaOnly set alongside an Event", s.Stem)
			}
			if seen[s.Stem] {
				t.Errorf("stem %q used twice", s.Stem)
			}
			seen[s.Stem] = true
			continue
		}
		if s.Event == 0 {
			t.Errorf("%s: no event", s.Stem)
		}
		n := s.Variants
		if n < 1 {
			n = 1
		}
		for i := 0; i < n; i++ {
			stem := s.Stem
			if i > 0 {
				stem = s.Stem + "_v" + string(rune('0'+i+1))
			}
			if seen[stem] {
				t.Errorf("stem %q used twice", stem)
			}
			seen[stem] = true
		}
	}
}

// TestFilterMedia — the helper picks the wanted id when present and reports nothing (not the
// whole list) when it is absent: a caller must never fall back to an unrelated media.
func TestFilterMedia(t *testing.T) {
	if got := filterMedia([]uint32{1, 2, 3}, 2); len(got) != 1 || got[0] != 2 {
		t.Fatalf("got %v", got)
	}
	if got := filterMedia([]uint32{1, 2, 3}, 9); got != nil {
		t.Fatalf("got %v, want nil", got)
	}
}

// TestGruntsAreKeyedByVoice — the eight Spartan grenade-throw grunts each come from their own
// voice's bank tag and event (Library sound audit, movement wiring sheet), so no voice can draw
// another voice's or another character's same-named `grenadethrow` line: one Sound per voice,
// eight distinct bank tags, eight distinct events, never a bank found by name.
func TestGruntsAreKeyedByVoice(t *testing.T) {
	want := map[string][2]uint32{
		"grenadethrow_spartan01": {0xb37d5ef5, 0x85f2a948},
		"grenadethrow_spartan02": {0x83339f03, 0x638d47e5},
		"grenadethrow_spartan03": {0x5b281069, 0x008b0f89},
		"grenadethrow_spartan04": {0x8c17065a, 0xa6b52917},
		"grenadethrow_spartan05": {0x2bc95207, 0xf04954fc},
		"grenadethrow_spartan06": {0x3087d26f, 0xb1189619},
		"grenadethrow_spartan07": {0x0b5da670, 0x4a6039d6},
		"grenadethrow_spartan08": {0xffce398a, 0xe8ab7fdb},
	}
	tags, events := map[uint32]bool{}, map[uint32]bool{}
	found := 0
	for _, s := range Sounds {
		w, ok := want[s.Stem]
		if !ok {
			continue
		}
		found++
		if s.Name != "" || s.Tag != w[0] || s.Event != w[1] || s.Media != 0 {
			t.Errorf("%s: tag %08x event %08x name %q media %d, want tag %08x event %08x", s.Stem, s.Tag, s.Event, s.Name, s.Media, w[0], w[1])
		}
		if tags[s.Tag] || events[s.Event] {
			t.Errorf("%s shares a bank or event with another voice", s.Stem)
		}
		tags[s.Tag], events[s.Event] = true, true
	}
	if found != len(want) {
		t.Errorf("found %d grunt voices, want %d", found, len(want))
	}
}

// TestShotProjectileBlastsPlayTheirProjsDetonationSound — every weapon the viewer's impact table
// (impactSound.ts) can name has a stem here (ManifestVersion 22), each its proj's own detonation
// event read node by node like the grenades: four Node layers of that event, one Split (the
// acoustic_space_type switch), offset 0. Before this, a rocket hit played nothing.
func TestShotProjectileBlastsPlayTheirProjsDetonationSound(t *testing.T) {
	want := map[string][3]uint32{
		"explosion_rocket":   {0x18686a35, 0x92098981, 0x33e84be3},
		"explosion_fuel_rod": {0x89c2ce4a, 0x537fc4c6, 0x02ab3877},
		"explosion_hydra":    {0x49978969, 0x9def0b25, 0x0c13e388},
	}
	found := map[string]bool{}
	for _, s := range Sounds {
		w, ok := want[s.Stem]
		if !ok {
			continue
		}
		found[s.Stem] = true
		if len(s.Layers) != 4 {
			t.Fatalf("%s: %d layers, want 4", s.Stem, len(s.Layers))
		}
		var splits int
		for _, l := range s.Layers {
			if l.Tag != w[0] || l.Event != w[1] || l.Node == 0 || l.Media != 0 || l.BaseOffsetMs != 0 {
				t.Errorf("%s: layer %+v, want tag %08x event %08x, a Node, no Media, offset 0", s.Stem, l, w[0], w[1])
			}
			if l.Split {
				splits++
				if l.Node != w[2] {
					t.Errorf("%s: split node %08x, want the switch %08x", s.Stem, l.Node, w[2])
				}
			}
		}
		if splits != 1 {
			t.Errorf("%s: %d split layers, want 1", s.Stem, splits)
		}
	}
	for stem := range want {
		if !found[stem] {
			t.Errorf("missing %s", stem)
		}
	}
}

// TestGrenadeExplosionsPlayOnlyTheirOwnDetonationSound — Frag, Plasma and Spike play only the
// grenade's own per-type detonation event (the proj's "detonation sound" field; its own
// bank/event, never shared across types), read node by node (ManifestVersion 18): four Layer
// entries, every one a Node of that event's tree with the event set (authored gain and delay), at
// BaseOffsetMs 0, exactly one Split (the acoustic_space_type switch: since version 19 every branch,
// two layers each once split, tagged with its values; splitSpaceNode) and
// one the shared tail 2ba1ad80. The "charged detonation effect"'s sound (snd! bb28f615: bank tag
// 9b9c2afb, event 99ddcc23) is a different detonation role and carries the electric crackle tail;
// no grenade stem may layer it back in (ManifestVersion 17).
func TestGrenadeExplosionsPlayOnlyTheirOwnDetonationSound(t *testing.T) {
	want := map[string][3]uint32{
		"explosion_frag":   {0x18686a35, 0xff32f29f, 0x0957ada1},
		"explosion_plasma": {0x67504511, 0xb472fbbe, 0x042134f6},
		"explosion_spike":  {0xd2b148e3, 0xfd46e8a3, 0x0ae86513},
	}
	ownTags := map[uint32]bool{}
	found := map[string]bool{}
	for _, s := range Sounds {
		if strings.HasPrefix(s.Stem, "explosion_") {
			for _, l := range s.Layers {
				if l.Tag == 0x9b9c2afb || l.Event == 0x99ddcc23 {
					t.Errorf("%s: layers the charged detonation effect's sound (bank 9b9c2afb, event 99ddcc23)", s.Stem)
				}
			}
		}
		w, ok := want[s.Stem]
		if !ok {
			continue
		}
		found[s.Stem] = true
		if len(s.Layers) != 4 {
			t.Fatalf("%s: %d layers, want 4", s.Stem, len(s.Layers))
		}
		var splits, tails int
		for _, l := range s.Layers {
			if l.Tag != w[0] || l.Event != w[1] || l.Node == 0 || l.Media != 0 || l.BaseOffsetMs != 0 {
				t.Errorf("%s: layer %+v, want tag %08x event %08x, a Node, no Media, offset 0", s.Stem, l, w[0], w[1])
			}
			if l.Split {
				splits++
				if l.Node != w[2] {
					t.Errorf("%s: split node %08x, want the switch %08x", s.Stem, l.Node, w[2])
				}
			}
			if l.Node == 0x2ba1ad80 {
				tails++
			}
		}
		if splits != 1 || tails != 1 {
			t.Errorf("%s: %d split layers and %d tail layers, want 1 and 1", s.Stem, splits, tails)
		}
		if ownTags[w[0]] {
			t.Errorf("%s: own bank %08x is shared with another grenade's own detonation sound", s.Stem, w[0])
		}
		ownTags[w[0]] = true
	}
	for stem := range want {
		if !found[stem] {
			t.Errorf("missing %s", stem)
		}
	}
}

// TestPlayerEventsHaveTheirWorldTwin — the followed player hears an equipment's `_player` event
// and every other player its `_nonplayer` event (ManifestVersion 30): each `_world` stem names
// another event than the stem it twins, in the same bank, and the Threat Sensor's player event is
// its own stem.
func TestPlayerEventsHaveTheirWorldTwin(t *testing.T) {
	byStem := map[string]Sound{}
	for _, s := range Sounds {
		byStem[s.Stem] = s
	}
	event := func(s Sound) (string, uint32) {
		if len(s.Layers) > 0 {
			return s.Layers[0].Name, s.Layers[0].Event
		}
		return s.Name, s.Event
	}
	for twin, want := range map[string]uint32{
		"camo_activate_world":         0x788950ef,
		"camo_deactivate_world":       0x4ccc5a7e,
		"shroud_deploy_world":         0x97fbdae6,
		"grapple_fire_world":          0x1478b180,
		"repulsor_kill_world":         0xa874ad2e,
		"thruster_activate_world":     0xc4c81ff9,
		"translocator_teleport_world": 0xc35cf81b,
	} {
		w, ok := byStem[twin]
		if !ok {
			t.Errorf("%s: no stem", twin)
			continue
		}
		base, ok := byStem[strings.TrimSuffix(twin, "_world")]
		if !ok {
			t.Errorf("%s: no player stem to twin", twin)
			continue
		}
		wb, we := event(w)
		bb, be := event(base)
		if we != want || we == be || wb != bb {
			t.Errorf("%s: event %08x bank %q, want %08x in the player stem's bank %q (player event %08x)", twin, we, wb, want, bb, be)
		}
	}
	p, ok := byStem["sensor_activate_player"]
	if !ok || p.Event != 0x5d40da42 || p.Tag != byStem["sensor_activate"].Tag {
		t.Errorf("sensor_activate_player = %+v, want event 5d40da42 in sensor_activate's bank", p)
	}
}
