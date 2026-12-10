// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

func openTestHost(t *testing.T, allow func(*http.Request) bool) *Host {
	t.Helper()
	x, err := Open(Options{DataDir: t.TempDir(), AllowOrigin: allow})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { x.Close(time.Second) })
	return x
}

func TestHostOpensOnePerProcess(t *testing.T) {
	x := openTestHost(t, nil)
	if _, err := Open(Options{DataDir: t.TempDir()}); !errors.Is(err, ErrOpen) {
		t.Fatalf("second Open: got %v, want ErrOpen", err)
	}
	x.Close(time.Second)
	y, err := Open(Options{DataDir: t.TempDir()})
	if err != nil {
		t.Fatalf("Open after Close: %v", err)
	}
	y.Close(time.Second)
}

func TestHostStatusWithoutGame(t *testing.T) {
	x := openTestHost(t, nil)
	if s := x.Status("00000000-0000-0000-0000-000000000000", meshjobs.QualityStandard); s.State != StateAbsent {
		t.Fatalf("unregistered match: state %q, want %q", s.State, StateAbsent)
	}
}

// muxNotFound is the body http.ServeMux gives a path no route matches.
const muxNotFound = "404 page not found\n"

// The host answers the routes the scene reads and nothing of the app's own screens.
func TestHostServesOnlyTheScenesRoutes(t *testing.T) {
	h := openTestHost(t, nil).Handler()
	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{http.MethodGet, "/api/auth/state", http.StatusNotFound},
		{http.MethodGet, "/api/matches", http.StatusNotFound},
		{http.MethodPost, "/api/films/import", http.StatusNotFound},
		{http.MethodGet, "/api/update/self", http.StatusNotFound},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
		if w.Code != tc.want || w.Body.String() != muxNotFound {
			t.Errorf("%s %s: %d %q, want the mux's own 404", tc.method, tc.path, w.Code, w.Body.String())
		}
	}
	// A route the scene reads reaches its handler: its answer for an unknown match is the
	// handler's, not the mux's.
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/matches/00000000-0000-0000-0000-000000000000/mesh/state", nil))
	if w.Body.String() == muxNotFound {
		t.Errorf("mesh/state is not bound")
	}
}

// The host decides the origin rule of state-changing requests; a GET is never checked.
func TestHostOriginRuleIsTheHosts(t *testing.T) {
	var asked int
	h := openTestHost(t, func(r *http.Request) bool { asked++; return r.Header.Get("Origin") == "https://app.example" }).Handler()
	post := func(origin string) int {
		r := httptest.NewRequest(http.MethodPost, "/api/matches/00000000-0000-0000-0000-000000000000/mesh/cancel", nil)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	if got := post("https://other.example"); got != http.StatusForbidden {
		t.Errorf("foreign origin: %d, want 403", got)
	}
	if got := post("https://app.example"); got == http.StatusForbidden {
		t.Errorf("the host's own origin was refused by the app's loopback rule")
	}
	r := httptest.NewRequest(http.MethodGet, "/api/matches/00000000-0000-0000-0000-000000000000/mesh/state", nil)
	r.Header.Set("Origin", "https://other.example")
	h.ServeHTTP(httptest.NewRecorder(), r)
	if asked != 2 {
		t.Errorf("the origin rule was asked %d times, want 2 (the two POSTs)", asked)
	}
}
