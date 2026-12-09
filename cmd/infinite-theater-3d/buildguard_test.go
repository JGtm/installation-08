// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestDifferentBuild — the decision: same commit attaches, a different one refuses, and a copy
// (or launch) that names no commit attaches as before.
func TestDifferentBuild(t *testing.T) {
	const a, b = "1111111aaaaaaa", "2222222bbbbbbb"
	cases := []struct {
		name           string
		running, owned string
		want           bool
	}{
		{"same commit", a, a, false},
		{"same commit, case differs", strings.ToUpper(a), a, false},
		{"different commit", a, b, true},
		{"dirty against clean", a + "-dirty", a, true},
		{"old server without the field", "", a, false},
		{"unstamped launch", a, "", false},
	}
	for _, c := range cases {
		if got := differentBuild(runningCopy{running: true, viewer: true, commit: c.running}, c.owned); got != c.want {
			t.Errorf("%s: differentBuild = %v, want %v", c.name, got, c.want)
		}
	}
}

// TestOpenOnExistingBuildGuard — on a running copy of another build no UI opens and the
// message names both builds; on the same build, or a copy older than the commit field, the UI
// opens on it as before.
func TestOpenOnExistingBuildGuard(t *testing.T) {
	const own, other = "aaaaaaa1111111", "bbbbbbb2222222"
	copyOn := func(health map[string]string) string {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, http.StatusOK, health)
		}))
		t.Cleanup(srv.Close)
		return srv.Listener.Addr().String()
	}
	origCommit, origShow := ownCommit, showBuildMismatch
	t.Cleanup(func() { ownCommit, showBuildMismatch = origCommit, origShow })
	ownCommit = func() string { return own }
	var shown []string
	showBuildMismatch = func(text string) { shown = append(shown, text) }

	// Another build: refused, nothing opens, the message names both versions and commits.
	urls := withFakeOpenBrowser(t)
	addr := copyOn(map[string]string{"ok": "true", "version": "9.9.9-other", "commit": other})
	err := openOnExisting(addr, errors.New("busy"), uiBrowser)
	if err == nil {
		t.Fatal("different build: want an error, got nil")
	}
	if got := readUrls(urls); len(got) != 0 {
		t.Fatalf("different build: opened %v, want nothing", got)
	}
	if len(shown) != 1 || !strings.Contains(shown[0], "9.9.9-other (build bbbbbbb)") ||
		!strings.Contains(shown[0], Version+" (build aaaaaaa)") || !strings.Contains(shown[0], "Close the running") {
		t.Fatalf("message = %q", shown)
	}

	// Same build, and an old copy without the field: attach as today, no message.
	for _, health := range []map[string]string{
		{"ok": "true", "version": Version, "commit": own},
		{"ok": "true", "version": "0.1.0"},
	} {
		shown = nil
		urls := withFakeOpenBrowser(t)
		addr := copyOn(health)
		if err := openOnExisting(addr, errors.New("busy"), uiBrowser); err != nil {
			t.Fatalf("%v: %v", health, err)
		}
		if got := readUrls(urls); len(got) != 1 || len(shown) != 0 {
			t.Fatalf("%v: opened %v, shown %q; want one open and no message", health, got, shown)
		}
	}
}

// TestHealthReportsCommit — /api/health names this build's commit.
func TestHealthReportsCommit(t *testing.T) {
	h := newTestHandlers(newFakeStore(t), nil)
	rec := httptest.NewRecorder()
	h.handleHealth(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if !strings.Contains(rec.Body.String(), `"commit":`) {
		t.Fatalf("body = %s, want a commit field", rec.Body.String())
	}
}
