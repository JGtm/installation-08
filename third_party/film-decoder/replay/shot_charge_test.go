// LOCAL-CHANGE (infinite-theater-3d): new file.
package replay

import "testing"

func gauge(v float32) *float32 { return &v }

// TestMarkChargedShots_Release reproduces batteryGauge.ts's own documented reading of match
// 19628ee2, slot 603 (Plasma Pistol c3542946): a run of one-quantum gauge-drain reads ending in
// a jump of more than one quantum (the charged shot's cost), with a shot landing on that release
// read's instant. CONFIRMED shape (not the match's exact timestamps, which the header of
// shot_charge.go quotes): drain reads 50 ms or less apart, climbing exactly one quantum each,
// for at least minDrainSteps, then a read that jumps further at the shot's own ms.
func TestMarkChargedShots_Release(t *testing.T) {
	const slot = uint32(603)
	base := float32(0.1)
	drainMs := []int64{441400, 441417, 441434, 441451, 441468, 441485, 441502}
	var reads []AmmoRead
	for i, ms := range drainMs {
		reads = append(reads, AmmoRead{Slot: slot, W: 0, Ms: ms, Gauge: gauge(base + float32(i)*gaugeQuantumF32)})
	}
	releaseMs := int64(441519)
	reads = append(reads, AmmoRead{Slot: slot, W: 0, Ms: releaseMs, Gauge: gauge(base + float32(len(drainMs))*gaugeQuantumF32 + 5*gaugeQuantumF32)})

	shots := []Shot{
		{Slot: slot, tUS: uint64(releaseMs) * uint64(fullRateTimeUnitUS)}, // the charged release
		{Slot: slot, tUS: 100_000 * uint64(fullRateTimeUnitUS)},           // an unrelated, normal shot
	}
	markChargedShots(shots, reads, 0)

	if !shots[0].Charged {
		t.Errorf("shot at the gauge's release instant must be Charged")
	}
	if shots[1].Charged {
		t.Errorf("a shot far from any gauge release must not be Charged")
	}
}

// TestMarkChargedShots_NoDrain says a shot gets no Charged mark when the gauge never shows a
// held-charge drain at all (a weapon the film writes no gauge for, or a tap-fire shot with no
// preceding drain run) — the negative the real decoder must never invent.
func TestMarkChargedShots_NoDrain(t *testing.T) {
	const slot = uint32(604)
	shots := []Shot{{Slot: slot, tUS: 50_000 * uint64(fullRateTimeUnitUS)}}
	markChargedShots(shots, nil, 0)
	if shots[0].Charged {
		t.Errorf("a shot with no ammo reads at all must not be Charged")
	}
}

// TestMarkChargedShots_ShortRunIgnored says a drain run shorter than minDrainSteps (not a real
// held charge — jitter, or a weapon-swap read) never marks a release Charged.
func TestMarkChargedShots_ShortRunIgnored(t *testing.T) {
	const slot = uint32(605)
	base := float32(0.1)
	reads := []AmmoRead{
		{Slot: slot, W: 0, Ms: 1000, Gauge: gauge(base)},
		{Slot: slot, W: 0, Ms: 1017, Gauge: gauge(base + gaugeQuantumF32)},
		{Slot: slot, W: 0, Ms: 1034, Gauge: gauge(base + 10*gaugeQuantumF32)}, // jump after only 1 drain step
	}
	shots := []Shot{{Slot: slot, tUS: 1034 * uint64(fullRateTimeUnitUS)}}
	markChargedShots(shots, reads, 0)
	if shots[0].Charged {
		t.Errorf("a jump after fewer than minDrainSteps one-quantum reads must not count as a charge release")
	}
}
