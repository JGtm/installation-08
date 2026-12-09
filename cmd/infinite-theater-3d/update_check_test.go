// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// update_check_test.go — the release version ordering (TestVersionNewer) and the
// check's answer on the release API's 200 (newer), 200 (same), 404 and 500
// (TestCheckForUpdate), the release name and notes (TestCheckForUpdateNotes), and the on-demand
// re-check's throttle (TestReleaseCheckThrottle, TestRecheckUpdatesChannel), against httptest
// servers.

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"
)

// TestVersionNewer — the release version ordering the update check relies on.
func TestVersionNewer(t *testing.T) {
	cases := []struct {
		latest, current string
		want            bool
	}{
		{"0.1.0-test.24", "0.1.0-test.23-rc7", true},
		{"0.1.0-test.23", "0.1.0-test.23-rc7", true},
		{"0.1.0", "0.1.0-test.30", true},
		{"v0.1.0-test.24", "0.1.0-test.23-rc7", true},
		{"0.1.0-test.23-rc7", "0.1.0-test.23-rc7", false},
		{"0.1.0-test.23-rc7", "0.1.0-test.24", false},
		{"0.1.0-test.24", "0.1.0", false},
		{"0.2.0", "0.1.0-dev", false},
		{"0.1.0-test.24", "0.1.0-dev", false},
	}
	for _, tc := range cases {
		if got := versionNewer(tc.latest, tc.current); got != tc.want {
			t.Errorf("versionNewer(%q, %q) = %v, want %v", tc.latest, tc.current, got, tc.want)
		}
	}
}

// releaseTestServer serves a latest-release answer with the given status, tag and
// URL, and records that the request carries the API's Accept header and a
// User-Agent.
func releaseTestServer(t *testing.T, status int, tag, url string) *httptest.Server {
	t.Helper()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Accept"); got != "application/vnd.github+json" {
			t.Errorf("Accept = %q, want application/vnd.github+json", got)
		}
		if r.Header.Get("User-Agent") == "" {
			t.Error("request carried no User-Agent header")
		}
		w.WriteHeader(status)
		if status == http.StatusOK {
			_ = json.NewEncoder(w).Encode(map[string]string{"tag_name": tag, "html_url": url})
		}
	}))
	t.Cleanup(ts.Close)
	return ts
}

// TestCheckForUpdate — the check's answer on the API's 200 (newer), 200 (same),
// 404 (no release yet) and 500.
func TestCheckForUpdate(t *testing.T) {
	t.Run("newer release", func(t *testing.T) {
		const tagURL = "https://github.com/llampwall/hindsight/releases/tag/v0.1.0-test.24"
		ts := releaseTestServer(t, http.StatusOK, "v0.1.0-test.24", tagURL)
		info := checkForUpdate(context.Background(), ts.Client(), ts.URL, "0.1.0-test.23-rc7")
		if !info.Checked || info.Err != "" {
			t.Fatalf("info = %+v, want checked with no error", info)
		}
		if !info.Newer || info.Latest != "0.1.0-test.24" || info.URL != tagURL || info.Current != "0.1.0-test.23-rc7" {
			t.Fatalf("info = %+v, want latest 0.1.0-test.24, newer, URL set", info)
		}
	})
	t.Run("same version", func(t *testing.T) {
		ts := releaseTestServer(t, http.StatusOK, "v0.1.0-test.23-rc7", "https://github.com/llampwall/hindsight/releases/tag/v0.1.0-test.23-rc7")
		info := checkForUpdate(context.Background(), ts.Client(), ts.URL, "0.1.0-test.23-rc7")
		if !info.Checked || info.Newer || info.Err != "" {
			t.Fatalf("info = %+v, want checked, not newer, no error", info)
		}
	})
	t.Run("no release yet", func(t *testing.T) {
		ts := releaseTestServer(t, http.StatusNotFound, "", "")
		info := checkForUpdate(context.Background(), ts.Client(), ts.URL, "0.1.0")
		if !info.Checked || info.Newer || info.Err != "" {
			t.Fatalf("info = %+v, want checked, not newer, no error", info)
		}
	})
	t.Run("api failure", func(t *testing.T) {
		ts := releaseTestServer(t, http.StatusInternalServerError, "", "")
		info := checkForUpdate(context.Background(), ts.Client(), ts.URL, "0.1.0")
		if info.Checked || info.Err == "" {
			t.Fatalf("info = %+v, want unchecked with an error", info)
		}
	})
}

// countingReleaseServer serves a latest release with a name and a markdown body, counting the
// requests it answers.
func countingReleaseServer(t *testing.T, tag, name, body string, hits *atomic.Int32) *httptest.Server {
	t.Helper()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"tag_name": tag, "html_url": "https://github.com/llampwall/hindsight/releases/tag/" + tag, "name": name, "body": body,
		})
	}))
	t.Cleanup(ts.Close)
	return ts
}

// TestCheckForUpdateNotes — the check carries the release's name and notes, the notes capped at
// releaseNotesMax on a character boundary.
func TestCheckForUpdateNotes(t *testing.T) {
	var hits atomic.Int32
	ts := countingReleaseServer(t, "v0.2.3", " Hindsight 0.2.3 ", "### Fixes\n- **Faster** loads\n", &hits)
	info := checkForUpdate(context.Background(), ts.Client(), ts.URL, "0.2.2")
	if info.Name != "Hindsight 0.2.3" || info.Notes != "### Fixes\n- **Faster** loads" {
		t.Fatalf("name %q notes %q, want the release's name and trimmed body", info.Name, info.Notes)
	}
	long := strings.Repeat("é", releaseNotesMax) // two bytes each: twice the cap
	ts2 := countingReleaseServer(t, "v0.2.3", "", long, &hits)
	info = checkForUpdate(context.Background(), ts2.Client(), ts2.URL, "0.2.2")
	if len(info.Notes) > releaseNotesMax+8 || !utf8.ValidString(info.Notes) || !strings.HasSuffix(info.Notes, "…") {
		t.Fatalf("long notes: %d bytes, valid %v, want capped near %d with a cut mark", len(info.Notes), utf8.ValidString(info.Notes), releaseNotesMax)
	}
}

// TestReleaseCheckThrottle — an on-demand re-check under updateRecheckAfter after the last one
// answers the cache without asking the API; after it, the API is asked again. A -dev build never
// asks.
func TestReleaseCheckThrottle(t *testing.T) {
	var hits atomic.Int32
	ts := countingReleaseServer(t, "v0.2.3", "", "notes", &hits)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	c := &releaseChecker{api: ts.URL, client: ts.Client(), version: "0.2.2", now: func() time.Time { return now }}
	if info := c.check(context.Background(), updateRecheckAfter); !info.Checked || !info.Newer || hits.Load() != 1 {
		t.Fatalf("first check: %+v, hits %d, want checked and newer after one request", info, hits.Load())
	}
	now = now.Add(updateRecheckAfter - time.Second)
	if info := c.check(context.Background(), updateRecheckAfter); !info.Checked || hits.Load() != 1 {
		t.Fatalf("re-check inside the window: %+v, hits %d, want the cached answer and no request", info, hits.Load())
	}
	now = now.Add(2 * time.Second)
	if c.check(context.Background(), updateRecheckAfter); hits.Load() != 2 {
		t.Fatalf("re-check after the window: hits %d, want 2", hits.Load())
	}
	// A check already under way: the second caller gets the cache, no second request.
	c.mu.Lock()
	c.running = true
	c.mu.Unlock()
	now = now.Add(time.Hour)
	if c.check(context.Background(), updateRecheckAfter); hits.Load() != 2 {
		t.Fatalf("re-check while one runs: hits %d, want 2", hits.Load())
	}

	dev := &releaseChecker{api: ts.URL, client: ts.Client(), version: "0.2.3-dev", now: time.Now}
	if info := dev.check(context.Background(), 0); info.Checked || hits.Load() != 2 {
		t.Fatalf("-dev build: %+v, hits %d, want unchecked and no request", info, hits.Load())
	}
}

// TestRecheckUpdatesChannel — the re-check asks the channel too, throttled the same way, and never
// while an apply is under way.
func TestRecheckUpdatesChannel(t *testing.T) {
	var releaseHits atomic.Int32
	rs := countingReleaseServer(t, "v0.2.3", "", "", &releaseHits)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	rc := &releaseChecker{api: rs.URL, client: rs.Client(), version: "0.2.2", now: clock}

	pub, priv := testKey(t)
	var m updateManifest
	var manifestHits atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/manifest.json", func(w http.ResponseWriter, r *http.Request) {
		manifestHits.Add(1)
		_ = json.NewEncoder(w).Encode(m)
	})
	srv := httptest.NewTLSServer(mux)
	t.Cleanup(srv.Close)
	m = testManifest(priv, []byte("exe"), "https://example.invalid/hindsight.exe")
	m.Version = "0.2.3"
	m = signManifest(m, priv)
	su := &selfUpdater{manifestURL: srv.URL + "/manifest.json", pub: pub, current: "oldcommit", version: "0.2.2",
		client: srv.Client(), now: clock, st: selfUpdateStatus{Enabled: true, Phase: "idle"}}

	ans := recheckUpdates(context.Background(), rc, su)
	if !ans.Release.Newer || !ans.Self.Available || ans.Self.Version != "0.2.3" || manifestHits.Load() != 1 || releaseHits.Load() != 1 {
		t.Fatalf("first re-check: %+v (manifest %d, release %d), want both checked once", ans, manifestHits.Load(), releaseHits.Load())
	}
	now = now.Add(time.Minute)
	recheckUpdates(context.Background(), rc, su)
	if manifestHits.Load() != 1 || releaseHits.Load() != 1 {
		t.Fatalf("re-check inside the window: manifest %d, release %d, want 1 and 1", manifestHits.Load(), releaseHits.Load())
	}
	// An apply under way: the channel is left alone even after the window.
	now = now.Add(time.Hour)
	su.setPhase("downloading", nil)
	recheckUpdates(context.Background(), rc, su)
	if manifestHits.Load() != 1 || releaseHits.Load() != 2 {
		t.Fatalf("re-check during an apply: manifest %d, release %d, want 1 and 2", manifestHits.Load(), releaseHits.Load())
	}
	// No channel: the answer still carries the release state and an idle, disabled channel.
	now = now.Add(time.Hour)
	if ans := recheckUpdates(context.Background(), rc, nil); ans.Self.Enabled || ans.Self.Phase != "idle" || !ans.Release.Checked {
		t.Fatalf("no channel: %+v", ans)
	}
}
