// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

// TestOriginAllowedDefaultRule: the default rule lets through a request with no Origin and
// one from a loopback host, and refuses any other site.
func TestOriginAllowedDefaultRule(t *testing.T) {
	cases := map[string]bool{
		"":                          true,
		"http://localhost:8177":     true,
		"http://127.0.0.1:8177":     true,
		"http://[::1]:8177":         true,
		"https://evil.example.com":  false,
		"https://localhost.evil.io": false,
		"://bad":                    false,
	}
	for origin, want := range cases {
		r := httptest.NewRequest(http.MethodPost, "/api/matches/ffff/mesh/build", nil)
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if got := originAllowed(r); got != want {
			t.Errorf("origin %q: allowed = %v, want %v", origin, got, want)
		}
	}
}

// TestAllowOriginReplacesTheDefaultRule: a handler given its own origin rule asks that rule on
// every state-changing route instead of the loopback one, in both directions.
func TestAllowOriginReplacesTheDefaultRule(t *testing.T) {
	root := meshTestStore(t)
	h := newTestHandlers(root, meshTestRunner(t, root))
	h.allowOrigin = func(r *http.Request) bool { return r.Header.Get("Origin") == "https://host.example" }
	h.mux = h.buildMux()

	// The match is unknown, so a request the rule lets through answers 404 and starts no build.
	build := func(origin string) int {
		headers := map[string]string{}
		if origin != "" {
			headers["Origin"] = origin
		}
		return postMesh(t, h, "/api/matches/ffff/mesh/build", headers).Code
	}
	if code := build("https://host.example"); code != http.StatusNotFound {
		t.Fatalf("the host's own origin answered %d, want 404 (let through)", code)
	}
	if code := build("http://localhost:8177"); code != http.StatusForbidden {
		t.Fatalf("a loopback origin the host's rule refuses answered %d, want 403", code)
	}
	if code := build(""); code != http.StatusForbidden {
		t.Fatalf("a request without Origin the host's rule refuses answered %d, want 403", code)
	}
	// Every state-changing route goes through the same rule.
	for _, path := range []string{"/api/matches/ffff/mesh/cancel", "/api/matches/ffff/variant/build"} {
		if code := postMesh(t, h, path, map[string]string{"Origin": "https://evil.example.com"}).Code; code != http.StatusForbidden {
			t.Errorf("%s from a refused origin answered %d, want 403", path, code)
		}
	}
}

// TestVariantBuildRevisionOverride: a revision given by the host replaces the executable
// fingerprint in the variant cache key, and clearing it returns to the fingerprint.
func TestVariantBuildRevisionOverride(t *testing.T) {
	key := func() string {
		return variantCacheKey("asset", "version", "map", "build", meshjobs.QualityStandard, []byte("variant"))
	}
	fingerprint := variantBuildRevision()
	if fingerprint == "" {
		t.Fatal("the running build needs a fingerprint")
	}
	byDefault := key()
	t.Cleanup(func() { setBuildRevision("") })

	setBuildRevision("host-1.0.0")
	if got := variantBuildRevision(); got != "host-1.0.0" {
		t.Fatalf("revision = %q, want the host's", got)
	}
	first := key()
	if first == "" || first == byDefault {
		t.Fatalf("the host's revision must give a key of its own: %q vs %q", first, byDefault)
	}
	setBuildRevision("host-1.0.1")
	if key() == first {
		t.Fatal("a new host revision must change the key")
	}
	setBuildRevision("")
	if variantBuildRevision() != fingerprint || key() != byDefault {
		t.Fatal("an empty revision must return to the executable fingerprint")
	}
}
