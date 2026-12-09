// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package vehiclesounds

import "testing"

// TestFNV1MatchesTheLibrarysRTPCIds checks the RTPC labels against the ids the Library confirmed
// on the engine banks (docs/research/vehicle-engine-sound.md).
func TestFNV1MatchesTheLibrarysRTPCIds(t *testing.T) {
	for name, want := range map[string]uint32{
		"veh_rpm":                            0x4bc9542c,
		"veh_throttle":                       0x7ef0f811,
		"veh_gear":                           0x877ddcd4,
		"veh_velocity_directional_magnitude": 0x85234ec6,
		"veh_velocity_directional_forward":   0x50938763,
		"veh_turn_desired_yaw":               0x9c7af1a3,
		"veh_boost":                          0xd333d8ba,
	} {
		if got := FNV1(name); got != want {
			t.Errorf("FNV1(%q) = %08x, want %08x", name, got, want)
		}
		if rtpcNameByID[want] != name {
			t.Errorf("rtpcNameByID[%08x] = %q, want %q", want, rtpcNameByID[want], name)
		}
	}
}
