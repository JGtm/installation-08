// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// waitFor polls cond until it is true or the timeout elapses.
func waitFor(t *testing.T, timeout time.Duration, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	if !cond() {
		t.Fatalf("condition not met within %s", timeout)
	}
}

func writeWebFile(t *testing.T, dir, name, content string) {
	t.Helper()
	full := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// embeddedViewer is a stand-in for the tree a tagged build embeds.
func embeddedViewer() fstest.MapFS {
	return fstest.MapFS{
		"index.html":    {Data: []byte("<html>embedded</html>")},
		"assets/app.js": {Data: []byte("embedded-js")},
	}
}

// TestEmbeddedSelectionOrder: the --web directory wins over the embedded viewer, the
// embedded viewer answers when no directory is given, and with neither the mux answers.
func TestEmbeddedSelectionOrder(t *testing.T) {
	root := newFakeStore(t)
	dir := t.TempDir()
	writeWebFile(t, dir, "index.html", "<html>dir</html>")

	hDir := newServerHandlers(root, dir, nil, weapons.Catalog{}, testLabelCatalog)
	hDir.webFS = embeddedViewer()
	rec := get(t, hDir, "/", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "dir") {
		t.Fatalf("dir wins: status=%d body=%s", rec.Code, rec.Body.String())
	}

	hEmbedded := newServerHandlers(root, "", nil, weapons.Catalog{}, testLabelCatalog)
	hEmbedded.webFS = embeddedViewer()
	rec = get(t, hEmbedded, "/", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "embedded") {
		t.Fatalf("embedded answers: status=%d body=%s", rec.Code, rec.Body.String())
	}

	hNone := newServerHandlers(root, "", nil, weapons.Catalog{}, testLabelCatalog)
	hNone.webFS = nil
	rec = get(t, hNone, "/", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("no viewer: status=%d, want 404", rec.Code)
	}
}

// TestServeEmbeddedViewer: the embedded viewer answers a named asset with its own
// content, answers index.html for a client route, and leaves the API and the /static/
// routes to the mux.
func TestServeEmbeddedViewer(t *testing.T) {
	root := newFakeStore(t)
	h := newServerHandlers(root, "", nil, weapons.Catalog{}, testLabelCatalog)
	h.webFS = embeddedViewer()

	rec := get(t, h, "/assets/app.js", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != "embedded-js" {
		t.Fatalf("asset: status=%d body=%s", rec.Code, rec.Body.String())
	}
	for _, route := range []string{"/match/abc", "/assets", "/dev/map.glb"} {
		rec = get(t, h, route, nil)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "embedded") {
			t.Fatalf("client route %s: status=%d body=%s", route, rec.Code, rec.Body.String())
		}
	}
	rec = get(t, h, "/api/health", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "version") {
		t.Fatalf("api priority: status=%d body=%s", rec.Code, rec.Body.String())
	}
}

// TestServeEmbeddedCacheHeaders: the page and the unhashed files are fetched again on every
// load (an update must show the new page), while Vite's hashed assets/ files are kept for good.
func TestServeEmbeddedCacheHeaders(t *testing.T) {
	root := newFakeStore(t)
	h := newServerHandlers(root, "", nil, weapons.Catalog{}, testLabelCatalog)
	h.webFS = embeddedViewer()

	for path, want := range map[string]string{
		"/":              "no-cache",
		"/match/abc":     "no-cache",
		"/assets/app.js": "public, max-age=31536000, immutable",
	} {
		rec := get(t, h, path, nil)
		if got := rec.Header().Get("Cache-Control"); rec.Code != http.StatusOK || got != want {
			t.Fatalf("%s: status=%d Cache-Control=%q, want %q", path, rec.Code, got, want)
		}
	}
}

// TestStaticRoutesStayWithTheMux: a /static/ path is answered by the mux's own routes
// (icons, ranks, sounds), never by the viewer's index.html, with a --web directory and
// with the embedded viewer alike.
func TestStaticRoutesStayWithTheMux(t *testing.T) {
	root := newFakeStore(t)
	dir := t.TempDir()
	writeWebFile(t, dir, "index.html", "<html>dir</html>")
	hDir := newServerHandlers(root, dir, nil, weapons.Catalog{}, testLabelCatalog)
	hEmbedded := newServerHandlers(root, "", nil, weapons.Catalog{}, testLabelCatalog)
	hEmbedded.webFS = embeddedViewer()

	for name, h := range map[string]serverHandlers{"dir": hDir, "embedded": hEmbedded} {
		rec := get(t, h, "/static/sounds/halo_infinite/absent.ogg", nil)
		if rec.Code != http.StatusNotFound || strings.Contains(rec.Body.String(), "<html>") {
			t.Fatalf("%s: status=%d body=%s, want the sound route's 404", name, rec.Code, rec.Body.String())
		}
	}
}

// TestServeIndexFallback — with a --web directory, a deep client route answers
// index.html (the behavior the embedded viewer must match).
func TestServeIndexFallback(t *testing.T) {
	root := newFakeStore(t)
	web := t.TempDir()
	writeWebFile(t, web, "index.html", "<html>home</html>")
	h := newServerHandlers(root, web, nil, weapons.Catalog{}, testLabelCatalog)
	rec := get(t, h, "/match/abc/extra", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "home") {
		t.Fatalf("fallback: status=%d body=%s", rec.Code, rec.Body.String())
	}
}

// TestHealthReportsViewer: /api/health says whether this server serves the viewer.
func TestHealthReportsViewer(t *testing.T) {
	health := func(h serverHandlers) string {
		rec := httptest.NewRecorder()
		h.handleHealth(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
		return rec.Body.String()
	}
	h := newTestHandlers(newFakeStore(t), nil)
	h.web, h.webFS = "", nil
	if body := health(h); !strings.Contains(body, `"viewer":"false"`) {
		t.Fatalf("no viewer: body = %s", body)
	}
	h.webFS = embeddedViewer()
	if body := health(h); !strings.Contains(body, `"viewer":"true"`) {
		t.Fatalf("embedded viewer: body = %s", body)
	}
}
