// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestGpuRelaunchGuardOncePerWindow(t *testing.T) {
	var g gpuRelaunchGuard
	t0 := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	if !g.allow(t0) {
		t.Fatal("the first relaunch must be allowed")
	}
	if g.allow(t0.Add(gpuRelaunchEvery - time.Second)) {
		t.Fatal("a second relaunch inside gpuRelaunchEvery must fall back to the page's reload")
	}
	if !g.allow(t0.Add(gpuRelaunchEvery)) {
		t.Fatal("a relaunch after gpuRelaunchEvery must be allowed again")
	}
}

func TestGpuRelaunchRequestSameOriginOnly(t *testing.T) {
	origin := "http://127.0.0.1:8177"
	cases := []struct {
		href, resume string
		want         bool
	}{
		{"http://127.0.0.1:8177/?v=1#/match/abc", `{"matchId":"abc"}`, true},
		{"http://127.0.0.1:8177/", "", true},
		{"https://example.com/#/match/abc", "", false},
		{"http://127.0.0.1:8178/", "", false},
		{"http://127.0.0.1:8177/", strings.Repeat("x", gpuResumeMaxBytes+1), false},
	}
	for _, c := range cases {
		if got := gpuRelaunchRequest(c.href, c.resume, origin); got != c.want {
			t.Errorf("gpuRelaunchRequest(%q, %d bytes) = %v, want %v", c.href, len(c.resume), got, c.want)
		}
	}
	if gpuRelaunchRequest("http://127.0.0.1:8177/", "", "") {
		t.Error("no app origin must refuse")
	}
}

func TestGpuResumeInitJS(t *testing.T) {
	if gpuResumeInitJS("", "n1") != "" {
		t.Fatal("no resume, no script")
	}
	resume := `{"matchId":"abc","frame":4162,"note":"quote ' and </script>"}`
	js := gpuResumeInitJS(resume, "n1")
	quoted, _ := json.Marshal(resume)
	for _, want := range []string{string(quoted), `"it3d:gpu-resume"`, `"it3d:gpu-relaunch-applied:n1"`, "sessionStorage"} {
		if !strings.Contains(js, want) {
			t.Errorf("script lacks %s:\n%s", want, js)
		}
	}
	// The key must stay the page's (gpuRecovery3d.ts RESUME_KEY).
	if gpuResumeKey != "it3d:gpu-resume" {
		t.Errorf("gpuResumeKey %q differs from gpuRecovery3d.ts RESUME_KEY", gpuResumeKey)
	}
}
