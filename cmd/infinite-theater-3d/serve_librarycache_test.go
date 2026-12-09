// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestLibraryFileCaching — a library file answers with what the page's HTTP cache needs to keep
// it: a second use of an effect image revalidates to a 304 instead of the whole file, and a
// content-addressed texture is immutable.
func TestLibraryFileCaching(t *testing.T) {
	dir := t.TempDir()
	serve := func(name, etag string) *httptest.ResponseRecorder {
		t.Helper()
		full := filepath.Join(dir, name)
		if _, err := os.Stat(full); err != nil {
			if err := os.WriteFile(full, []byte(strings.Repeat("x", 4096)), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		f, err := os.Open(full)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		info, _ := f.Stat()
		req := httptest.NewRequest(http.MethodGet, "/api/weapons/"+name, nil)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		rec := httptest.NewRecorder()
		serveLibraryContent(rec, req, name, info, f)
		return rec
	}
	first := serve("fx-fe7d996e.png", "")
	etag := first.Header().Get("ETag")
	if first.Code != http.StatusOK || etag == "" || first.Header().Get("Cache-Control") != "no-cache" || first.Header().Get("Last-Modified") == "" {
		t.Fatalf("first answer %d, headers %v", first.Code, first.Header())
	}
	if again := serve("fx-fe7d996e.png", etag); again.Code != http.StatusNotModified || again.Body.Len() != 0 {
		t.Fatalf("revalidation answered %d with %d bytes, want 304 and none", again.Code, again.Body.Len())
	}
	texture := "texture-" + strings.Repeat("4a", 32) + ".ktx2"
	if cc := serve(texture, "").Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Fatalf("content-addressed texture Cache-Control = %q, want immutable", cc)
	}
}
