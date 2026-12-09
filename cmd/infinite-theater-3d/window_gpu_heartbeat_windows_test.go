// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"testing"
	"time"
)

// tickTo runs the watch once a second from `from` to `to` and returns the fires.
func tickTo(h *gpuHeartbeat, from, to time.Time) []gpuSilence {
	var fired []gpuSilence
	for t := from; !t.After(to); t = t.Add(time.Second) {
		if s, ok := h.check(t); ok {
			fired = append(fired, s)
		}
	}
	return fired
}

func TestGpuHeartbeatFiresOnceAfterSilence(t *testing.T) {
	t0 := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	var h gpuHeartbeat
	h.beat(t0, true, "m1", float64(t0.Add(-20*time.Second).UnixMilli()))
	if f := tickTo(&h, t0.Add(time.Second), t0.Add(29*time.Second)); len(f) != 0 {
		t.Fatalf("fired before the limit: %+v", f)
	}
	f := tickTo(&h, t0.Add(30*time.Second), t0.Add(90*time.Second))
	if len(f) != 1 {
		t.Fatalf("want one fire, got %d", len(f))
	}
	if f[0].silence != 30*time.Second || f[0].matchID != "m1" || f[0].sinceReady != 50*time.Second {
		t.Fatalf("fire %+v", f[0])
	}
	// The next armed beat arms it again.
	t1 := t0.Add(100 * time.Second)
	h.beat(t1, true, "m1", 0)
	if f := tickTo(&h, t1.Add(time.Second), t1.Add(31*time.Second)); len(f) != 1 {
		t.Fatalf("want one fire after re-arming, got %d", len(f))
	}
}

func TestGpuHeartbeatNoFireWhenDisarmed(t *testing.T) {
	t0 := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	var h gpuHeartbeat
	h.beat(t0, false, "m1", 0) // loading, off the match, or no window gives frames
	if f := tickTo(&h, t0, t0.Add(5*time.Minute)); len(f) != 0 {
		t.Fatalf("fired while disarmed: %+v", f)
	}
	h.beat(t0, true, "m1", 0)
	h.disarm() // the window is being recreated
	if f := tickTo(&h, t0, t0.Add(5*time.Minute)); len(f) != 0 {
		t.Fatalf("fired after disarm: %+v", f)
	}
}

func TestGpuHeartbeatSleepGapRestartsCount(t *testing.T) {
	t0 := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	var h gpuHeartbeat
	h.beat(t0, true, "m1", 0)
	tickTo(&h, t0.Add(time.Second), t0.Add(10*time.Second))
	// The PC slept for an hour: the next tick comes an hour late.
	wake := t0.Add(time.Hour)
	if _, ok := h.check(wake); ok {
		t.Fatal("fired on the tick after a sleep")
	}
	if f := tickTo(&h, wake.Add(time.Second), wake.Add(29*time.Second)); len(f) != 0 {
		t.Fatalf("fired within the limit after waking: %+v", f)
	}
	// The page never beats again after waking: a real silence, counted from the wake.
	if f := tickTo(&h, wake.Add(30*time.Second), wake.Add(31*time.Second)); len(f) != 1 {
		t.Fatalf("want one fire 30 s after waking, got %d", len(f))
	}
}

func TestGpuRelaunchGuardWouldAllowDoesNotRecord(t *testing.T) {
	var g gpuRelaunchGuard
	t0 := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	if !g.wouldAllow(t0) || !g.wouldAllow(t0) {
		t.Fatal("wouldAllow refused an unused guard")
	}
	if !g.allow(t0) {
		t.Fatal("allow refused after wouldAllow (wouldAllow recorded)")
	}
	if g.wouldAllow(t0.Add(time.Minute)) || !g.wouldAllow(t0.Add(gpuRelaunchEvery)) {
		t.Fatal("wouldAllow disagrees with the window")
	}
}
