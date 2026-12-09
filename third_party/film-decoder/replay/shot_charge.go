// LOCAL-CHANGE (infinite-theater-3d): new file.
package replay

import "math"

// shot_charge.go — marks a Shot as the RELEASE of a held charge, read from the same battery
// gauge the HUD's held-charge ball already uses (web's `batteryGauge.ts` `heldCharges`/
// `chargeHeldAt`; this file is the Go twin, run at build time instead of render time, so the
// signal travels in the document and a decoder test can hold it to the facts).
//
// WHY THE GAUGE, NOT A NEW DECODE: the film writes no charge button and no barrel/fire-mode
// index on the fire event (fire_events.go carries no such field); the ONLY per-instant signal
// a held charge leaves is the battery gauge's own one-quantum drain, already read for
// AmmoRead.Gauge (ammo_reads.go). A charged shot's RELEASE is the read that ends a drain run
// with a jump of more than one quantum — the charged shot's cost — and `batteryGauge.ts`'s own
// header documents this exactly on match 19628ee2, slot 603 (Plasma Pistol c3542946): the gauge
// climbs one quantum every ~16.7 ms from 429 618 ms to 441 474 ms (the held charge), then jumps
// from 0.167 to 0.246 at 441 503 ms, "the release, the same frame as the film's shot 1085 and
// its projectile". That fact is CONFIRMED (it is the frontend's own documented reading of a real
// film) and is what the test in shot_charge_test.go reproduces.
//
// WHAT THIS DOES NOT COVER: the charge-UP before the drain starts (the tag's charge time) is not
// in the film either, same limitation as `chargeHeldAt`. A weapon with no magazine-less battery
// (no AmmoRead.Gauge ever) never sets Charged — there is nothing to read.

// gaugeQuantumF32 is GAUGE_QUANTUM (batteryGauge.ts): one step of the film's 4096-level gauge.
const gaugeQuantumF32 = float32(1.0 / 4095.0)

// drainReadGapMs mirrors batteryGauge.ts's DRAIN_READ_GAP_MS: a drain read follows the previous
// one within this many ms (the film's delta packets are ~16.7 ms apart).
const drainReadGapMs = 50

// minDrainSteps mirrors batteryGauge.ts's MIN_DRAIN_STEPS: the fewest consecutive one-quantum
// steps that make a hold (about 0.1 s at the film's packet rate).
const minDrainSteps = 6

// shotChargeToleranceMs bounds how far a shot's own instant may sit from a gauge release before
// it stops counting as the shot that spent it: two frame intervals at the film's grid rate, wide
// enough for the shot event and the ammo-read packet (different record types) to land on
// slightly different packets of the same tick, never wide enough to reach the next shot.
const shotChargeToleranceMs = 50

// heldChargeRelease is one battery-gauge release: the read that closed a held charge's drain
// with a jump of more than one quantum, on a given life's slot and weapon emplacement.
type heldChargeRelease struct {
	slot uint32
	w    int
	ms   int64
}

// openDrain tracks one in-progress drain run per (slot, w), the Go twin of batteryGauge.ts's
// `open` map entry.
type openDrain struct {
	startMs, lastMs int64
	steps           int
}

// buildHeldChargeReleases reads every battery-gauge release out of `reads` (sorted by instant,
// as doc.AmmoReads already is): the drain-run-closing jump of [heldChargeRelease], one per
// (slot, w) run of at least [minDrainSteps] one-quantum steps. Pure port of
// `batteryGauge.ts`'s `heldCharges`, kept to the release instant only — build time has no use
// for the hold's start/end beyond detecting the release.
func buildHeldChargeReleases(reads []AmmoRead) []heldChargeRelease {
	type key struct {
		slot uint32
		w    int
	}
	type lastRead struct {
		ms    int64
		gauge float32
	}
	open := map[key]*openDrain{}
	last := map[key]lastRead{}
	var out []heldChargeRelease
	for _, r := range reads {
		if r.Gauge == nil {
			continue
		}
		k := key{r.Slot, r.W}
		prev, hasPrev := last[k]
		last[k] = lastRead{r.Ms, *r.Gauge}
		if !hasPrev {
			continue
		}
		step := int(math.Round(float64(*r.Gauge-prev.gauge) / float64(gaugeQuantumF32)))
		near := r.Ms-prev.ms <= drainReadGapMs
		o, hasOpen := open[k]
		if near && step == 1 {
			if hasOpen && o.lastMs == prev.ms {
				o.steps++
				o.lastMs = r.Ms
			} else {
				open[k] = &openDrain{startMs: prev.ms, lastMs: r.Ms, steps: 1}
			}
			continue
		}
		if hasOpen && o.lastMs == prev.ms && near && step > 1 && o.steps >= minDrainSteps {
			out = append(out, heldChargeRelease{slot: k.slot, w: k.w, ms: r.Ms})
		}
		delete(open, k)
	}
	return out
}

// markChargedShots sets Shot.Charged on every shot of `shots` whose slot has a battery-gauge
// release ([buildHeldChargeReleases]) within [shotChargeToleranceMs] of the shot's own instant.
// `origin` is the document's grid origin (same clock [AmmoRead.Ms] is built from, see
// ammo_reads.go), used to bring Shot.tUS onto that same axis.
func markChargedShots(shots []Shot, reads []AmmoRead, origin uint64) {
	releases := buildHeldChargeReleases(reads)
	if len(releases) == 0 {
		return
	}
	for i := range shots {
		s := &shots[i]
		if s.tUS < origin {
			continue
		}
		shotMs := int64((s.tUS - origin) / fullRateTimeUnitUS)
		for _, rel := range releases {
			if rel.slot != s.Slot {
				continue
			}
			if absDiffI64(shotMs, rel.ms) <= shotChargeToleranceMs {
				s.Charged = true
				break
			}
		}
	}
}

func absDiffI64(a, b int64) int64 {
	if a > b {
		return a - b
	}
	return b - a
}
