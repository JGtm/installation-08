// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/map-images/library"
)

// TestEmitterFlagsMatcherPairsByRelativeAngles: the Shock Rifle's arc systems (1e471031, event 0,
// systems 1 to 3) differ only by their relative angles; each himap system takes the flags of its own
// Library emitter, once, and a system no emitter matches takes none.
func TestEmitterFlagsMatcherPairsByRelativeAngles(t *testing.T) {
	roll := func(r float32) [2][3]float32 { return [2][3]float32{{0, 0, r}, {}} }
	lib := func(flags int, r float32) libEmitterEntry {
		return libEmitterEntry{
			sys: library.ParticleSystem{Event: 0, Location: 0x55990be4, Particle: 0x73eeddaa},
			em:  library.ParticleEmitter{Shape: 10, AxisScale: [3]float32{0.065, 1, 0}, RelativeAngles: roll(r), EmitterFlags: flags},
		}
	}
	m := &emitterFlagsMatcher{entries: []libEmitterEntry{lib(0x08, 1.5707964), lib(0x0c, -0.7853982), lib(0x00, -2.3561945)}}
	him := func(r float32) himap.SystemeParticules {
		s := himap.SystemeParticules{Event: 0, Location: 0x55990be4}
		s.Render.Particle = 0x73eeddaa
		s.Emitter = himap.EmetteurParticules{Shape: 10, AxisScale: [3]float32{0.065, 1, 0}, RelativeAngles: roll(r)}
		return s
	}
	for _, c := range []struct {
		r    float32
		want int
	}{{-0.7853982, 0x0c}, {1.5707964, 0x08}, {-2.3561945, 0x00}} {
		got, _, ok := m.flags(him(c.r))
		if !ok || got != c.want {
			t.Errorf("roll %v: flags %#x (matched %v), want %#x", c.r, got, ok, c.want)
		}
	}
	if _, _, ok := m.flags(him(1.5707964)); ok {
		t.Error("a Library emitter answered twice")
	}
	if _, _, ok := (*emitterFlagsMatcher)(nil).flags(him(0)); ok {
		t.Error("a nil matcher (no Library) matched")
	}
}

// TestEmitterFlagsMatcherCameraOffset: the matcher must also hand each himap system the Library
// system's own camera offset (+0x40), matched the same way as the flags above. Without it an idle
// (weapon/object-attached) effect's camera offset never reaches the exported system, unlike a shot
// effect's (`libSystems`, which copies ParticleSystem.CameraOffset directly). Confirmed from the
// game data: the Oddball skull's `029c944c` system 1 carries -0.025 (infinite-library
// docs/research/oddball-fp-depth.md section 4, "camera offset (system +0x40)").
func TestEmitterFlagsMatcherCameraOffset(t *testing.T) {
	m := &emitterFlagsMatcher{entries: []libEmitterEntry{{
		sys: library.ParticleSystem{Event: 0, Location: 0x54b94882, Particle: 0x029c944c, CameraOffset: -0.025},
		em:  library.ParticleEmitter{Shape: 1, AxisScale: [3]float32{1.1, 1.1, 1}, EmitterFlags: 0x08},
	}}}
	s := himap.SystemeParticules{Event: 0, Location: 0x54b94882}
	s.Render.Particle = 0x029c944c
	s.Emitter = himap.EmetteurParticules{Shape: 1, AxisScale: [3]float32{1.1, 1.1, 1}}
	flags, co, matched := m.flags(s)
	if !matched || flags != 0x08 {
		t.Fatalf("flags = %#x (matched %v), want 0x08 (true)", flags, matched)
	}
	if co != -0.025 {
		t.Errorf("cameraOffset = %v, want -0.025", co)
	}
	if _, _, ok := m.flags(s); ok {
		t.Error("a Library system answered twice")
	}
	if flags, co, ok := (*emitterFlagsMatcher)(nil).flags(s); ok || flags != 0 || co != 0 {
		t.Errorf("nil matcher: got (%#x, %v, %v), want (0, 0, false)", flags, co, ok)
	}
}
