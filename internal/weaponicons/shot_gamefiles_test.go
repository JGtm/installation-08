// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package weaponicons

import "testing"

// TestPlasmaPistolErrorFromGame — the Plasma Pistol's barrel 0 live error: its error fraction decays
// at 1 / 0.375 s (`runtime error deceleration rate` 2.6666667) and a shot adds its firing penalty
// function, a multi-spline on [0.45, 0.525] (`libtool tag c3542946 -grep error`); its crouched block
// is empty.
func TestPlasmaPistolErrorFromGame(t *testing.T) {
	tag, err := NewTagReader().Tag(0xc3542946)
	if err != nil {
		t.Skip(err)
	}
	s, err := ReadBarrelShot(tag)
	if err != nil {
		t.Fatal(err)
	}
	if s.ErrorDecelRate < 2.66 || s.ErrorDecelRate > 2.67 {
		t.Errorf("error deceleration rate %v", s.ErrorDecelRate)
	}
	f, err := penaltyMapping(s.FiringPenalty)
	if err != nil || f == nil || f.Type != 8 || f.Min != 0.45 || f.Max != 0.525 || len(f.Curves) != 1 || len(f.Curves[0]) != 2 {
		t.Fatalf("firing penalty %+v, %v", f, err)
	}
	if s.CrouchedPenalty != nil {
		t.Errorf("crouched penalty %d bytes, none expected", len(s.CrouchedPenalty))
	}
}

// TestShockRifleBarrelShotFromGame — every Shock Rifle variant's barrel fires the shock projectile
// (96555d72, or its parent e9536695 on 9ee5ff15) in bursts (three at 60 rounds a second; five at 30 on 9ee5ff15), and plays the
// firing effect 136580d8.
func TestShockRifleBarrelShotFromGame(t *testing.T) {
	r := NewTagReader()
	type burst struct {
		proj  uint32
		shots int
		rate  float32
	}
	// 9ee5ff15 (its parent projectile) fires five at 30 a second.
	for weap, w := range map[uint32]burst{0x1a22fee6: {0x96555d72, 3, 60}, 0x9387a8b9: {0x96555d72, 3, 60}, 0x9ee5ff15: {0xe9536695, 5, 30}} {
		tag, err := r.Tag(weap)
		if err != nil {
			t.Skip(err)
		}
		s, err := ReadBarrelShot(tag)
		if err != nil {
			t.Fatalf("%08x: %v", weap, err)
		}
		// A burst of fixed size at a fixed rate, one projectile each, no error angle.
		if s.Projectile != w.proj || s.FiringEffect != 0x136580d8 || s.ShotsPerFire != [2]int{w.shots, w.shots} || s.RoundsPerSecond != [2]float32{w.rate, w.rate} ||
			s.FireRecovery != 1 || s.ProjectilesPerShot != 1 || s.ErrorAngle != [2]float32{} {
			t.Errorf("%08x: %+v", weap, s)
		}
	}
}
