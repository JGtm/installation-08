//go:build gamefiles

// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package weapons

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/library"
)

// TestLibEffectMatchesHimap: where both readers read a system, the entry built from the Library's
// readers is himap's, field for field (the program family aside): the Plasma grenade's detonation
// 2ed0110d (4 systems himap reads of 7) and the Shock Rifle's idle effect 1e471031 (all 12).
func TestLibEffectMatchesHimap(t *testing.T) {
	root, err := resolveGameRoot("")
	if err != nil {
		t.Skip(err)
	}
	module, ok := installedModule(root, "ctf_breaker")
	if !ok {
		t.Skip("Breaker is not installed")
	}
	a, err := himap.OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	paths, err := himap.GeometrySearchPathMonde(root, module)
	if err != nil {
		t.Fatal(err)
	}
	gm, err := library.OpenModules(paths...)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = gm.Close() }()
	w := effectWriter{a: a, files: newEffectFiles(t.TempDir(), 0)}
	for _, id := range []uint32{0x2ed0110d, 0x1e471031} {
		hfx, err := a.EffetDeParticules(id)
		if err != nil {
			t.Fatalf("%08x himap: %v", id, err)
		}
		lfx, err := gm.ParticleEffect(id)
		if err != nil {
			t.Fatalf("%08x library: %v", id, err)
		}
		// The Library's systems by (event, particle, rank among that pair).
		lib := map[string]library.ParticleSystem{}
		seen := map[string]int{}
		for _, s := range lfx.Systems {
			k := fmt.Sprintf("%d/%08x", s.Event, s.Particle)
			lib[fmt.Sprintf("%s/%d", k, seen[k])] = s
			seen[k]++
		}
		seen = map[string]int{}
		matched := 0
		for _, s := range hfx.Systems {
			k := fmt.Sprintf("%d/%08x", s.Event, s.Render.Particle)
			key := fmt.Sprintf("%s/%d", k, seen[k])
			seen[k]++
			ls, ok := lib[key]
			if !ok {
				t.Errorf("%08x: system %s read by himap, not by the Library", id, key)
				continue
			}
			want, err := w.system(s)
			if err != nil {
				t.Fatal(err)
			}
			// himap reads a system's first emitter; the Library writes one entry per emitter, the
			// first of which is the one to compare.
			all, ok, err := w.libSystems(t.Context(), gm, fmt.Sprintf("%08x", id), ls)
			if err != nil || !ok || len(all) == 0 {
				t.Fatalf("%08x: system %s: library entry %v %v", id, key, ok, err)
			}
			got := all[0]
			got.Render.Program = ""
			// The motion fields only the Library reads (emitterMotion).
			got.Emitter.EmitterFlags, got.Emitter.EndingInterpolant = 0, nil
			got.Emitter.AccelerationStart, got.Emitter.AccelerationEnd = nil, nil
			wb, _ := json.Marshal(want)
			gb, _ := json.Marshal(got)
			if string(wb) != string(gb) {
				t.Errorf("%08x: system %s differs\n himap   %s\n library %s", id, key, wb, gb)
				continue
			}
			matched++
		}
		t.Logf("%08x: %d of himap's %d systems match the Library's entry (the Library reads %d)", id, matched, len(hfx.Systems), len(lfx.Systems))
	}
	// The Frag's detonation heat (d6b89d52) carries its heat map's own frame count, 15 (the Library's
	// particle_look.go at 7e5acef; the view reads the heat map's layer by it).
	fx, ok, err := w.libEffect(t.Context(), gm, 0x5251a763, 0)
	if err != nil || !ok {
		t.Fatalf("5251a763: %v %v", ok, err)
	}
	heat := 0
	for _, s := range fx.Systems {
		if s.Render.Program != "heat" {
			continue
		}
		heat++
		if c := s.Render.Constants["heatMap_texture_frameCount"]; len(c) != 1 || c[0] != 15 {
			t.Errorf("5251a763 heat system %s: heatMap_texture_frameCount %v, want [15]", s.Particle, c)
		}
	}
	if heat == 0 {
		t.Error("5251a763: no heat system")
	}
}

// TestFragDetonationFlare: the Frag's detonation (5251a763) carries its lens flare (27605c86),
// with its event's timing and drawable reflections.
func TestFragDetonationFlare(t *testing.T) {
	root, err := resolveGameRoot("")
	if err != nil {
		t.Skip(err)
	}
	module, ok := installedModule(root, "ctf_breaker")
	if !ok {
		t.Skip("Breaker is not installed")
	}
	a, err := himap.OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	w := effectWriter{a: a, files: newEffectFiles(t.TempDir(), 0)}
	flares := shotFlares(t.Context(), w, 0x5251a763)
	b, _ := json.Marshal(flares)
	t.Logf("%s", b)
	if len(flares) != 1 || flares[0].Lens != "27605c86" || len(flares[0].Reflections) == 0 {
		t.Fatalf("flares %s", b)
	}
}

// TestFragDetonationMono: the Frag's detonation streak f146d2f5 is a one-channel bitmap (its
// alpha is the channel, IdleTexture.Mono) and the starburst fc3c65ec is not.
func TestFragDetonationMono(t *testing.T) {
	root, err := resolveGameRoot("")
	if err != nil {
		t.Skip(err)
	}
	module, ok := installedModule(root, "ctf_breaker")
	if !ok {
		t.Skip("Breaker is not installed")
	}
	a, err := himap.OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	w := effectWriter{a: a, files: newEffectFiles(t.TempDir(), 0)}
	for id, want := range map[uint32]bool{0xf146d2f5: true, 0xfc3c65ec: false} {
		s, err := w.sheet(id)
		if err != nil {
			t.Fatalf("%08x: %v", id, err)
		}
		if s.mono != want {
			t.Errorf("%08x: mono %v, want %v", id, s.mono, want)
		}
	}
}

// TestLibMeshMatchesHimap: the Library's particle mesh writes the same fx-<id>.bin bytes as himap's.
func TestLibMeshMatchesHimap(t *testing.T) {
	root, err := resolveGameRoot("")
	if err != nil {
		t.Skip(err)
	}
	module, ok := installedModule(root, "ctf_breaker")
	if !ok {
		t.Skip("Breaker is not installed")
	}
	a, err := himap.OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	paths, err := himap.GeometrySearchPathMonde(root, module)
	if err != nil {
		t.Fatal(err)
	}
	gm, err := library.OpenModules(paths...)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = gm.Close() }()
	hd, ld := t.TempDir(), t.TempDir()
	hw := effectWriter{a: a, files: newEffectFiles(hd, 0)}
	lw := effectWriter{a: a, files: newEffectFiles(ld, 0)}
	both := 0
	for _, key := range strings.Fields(libraryMeshes) {
		id, err := parseKey(key)
		if err != nil {
			t.Fatal(err)
		}
		hf, herr := hw.model(id)
		lf, lerr := lw.libModel(gm, id)
		if herr != nil || lerr != nil {
			t.Logf("%s: himap %v, library %v", key, herr, lerr)
			continue
		}
		both++
		hb, _ := os.ReadFile(filepath.Join(hd, hf))
		lb, _ := os.ReadFile(filepath.Join(ld, lf))
		if !bytes.Equal(hb, lb) {
			t.Errorf("%s: himap %d bytes, library %d bytes, not equal", key, len(hb), len(lb))
		}
	}
	t.Logf("%d meshes read by both", both)
	if both < 3 {
		t.Errorf("only %d meshes read by both readers", both)
	}
}

// libraryMeshes are the particle meshes the weapon library's effects name (the fx-<id>.bin files of a
// full build, 2026-12-26). A build writes each once, by the reader of the pass that asks first
// (effectFiles.mesh), so the two readers have to agree on every one.
const libraryMeshes = `00005ca5 00007609 000108e8 0005a9e6 0005a9ec 0005a9ef 0005a9f0 0005a9f6 003a37fe 004066dc
0040861b 0040861d 0040861f 00408621 00408625 00408a91 00408a94 00408aac 00408af7 00408b1c 0088d5e1 033e6700
05ea4196 079d1d08 0a823160 1338bc59 138b6fa5 1523c9fa 1d72ba6e 1ecf36dc 1ed87b61 1fbec6b4 21c22528 2272b4a8
25f01786 29acade0 2b233574 2b6a1a75 2ccdb782 2fa0d8ad 3c8e80bc 3f1a6760 3f348fff 45649fa5 482707a5 4b6b5474
50a28025 528a46f8 53835be5 5408bc45 570249c4 577febc5 63ea5fd0 6beb24ac 6e979e1a 71466ed8 737c8a63 7664e8d9
779804d7 82081f79 86fb3637 8d92ddd5 9567cf2a 966b4782 9a3a3946 9e1ab8ca a16ed9b7 ae0d2e10 ae7821d1 ba33e67f
bd14c438 bd4bd8d5 bf3fba6d c1ef825b c3ddca2a ca44af5e cc35fdf4 daa82620 daea8420 dc250d38 de638384 dec178b9
e313ff24 e76fd88c e832033f eeb817ea ef0b5895 efb24e0b f5d50288 f7aae9c1 f96c31a3 fbdbd483 fbf57d6a feeddddb`

// TestSwordIdlePlasmaFromLibrary: the Energy Sword (4ff3937e) attaches its plasma 1dc92177 and
// 308e2e2d, none of whose systems himap reads (shaders 1b9b5020, 226542e6); the idle reader takes
// them through the Library's (libIdleEffect), with the functions that turn them off with 1 - age.
func TestSwordIdlePlasmaFromLibrary(t *testing.T) {
	if !libIdleEffects {
		t.Skip("the Library's idle effects are held back (libIdleEffects)")
	}
	root, err := himap.DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	module := filepath.Join(root, "pc", "levels", "multi", "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	if _, err := os.Stat(module); err != nil {
		t.Skip(err)
	}
	a, err := himap.OuvreArsenal(root, module)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	got, err := readIdleEffects(t.Context(), a, root, module, t.TempDir(), []string{"4ff3937e"})
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, e := range got["4ff3937e"] {
		seen[e.Effect] = true
		if len(e.Systems) == 0 {
			t.Errorf("%s: no system", e.Effect)
		}
		age := false
		for _, f := range e.Functions {
			age = age || f.Import == "age"
		}
		if !age {
			t.Errorf("%s: no function imports age (%+v)", e.Effect, e.Functions)
		}
	}
	for _, id := range []string{"1dc92177", "308e2e2d"} {
		if !seen[id] {
			t.Errorf("sword idle effect %s not read (%v)", id, seen)
		}
	}
}
