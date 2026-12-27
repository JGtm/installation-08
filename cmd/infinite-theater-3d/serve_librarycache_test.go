// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/firstperson"
	"github.com/llampwall/infinite-theater-3d/internal/spartanpieces"
	"github.com/llampwall/infinite-theater-3d/internal/texdepot"
	"github.com/llampwall/infinite-theater-3d/internal/weapons"
)

// TestPackedLibraryImages: an image the disk holds packed is served as it was stored by every library's
// route, whole and in ranges, and in a bundle.
func TestPackedLibraryImages(t *testing.T) {
	root := meshTestStore(t)
	h := newTestHandlers(root, nil)
	for library, dir := range map[string]string{
		"weapons": weapons.LibraryBuildDir(root.Dir()), "first-person": firstperson.LibraryBuildDir(root.Dir()),
		"spartan-pieces": spartanpieces.LibraryBuildDir(root.Dir()), "weapons, a model's own": weapons.WeaponModelDir(root.Dir()),
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		// A KTX2 file of raw blocks: its identifier and no supercompression.
		image := make([]byte, 80, 100_000)
		copy(image, "\xabKTX 20\xbb\r\n\x1a\n")
		image = append(image, bytes.Repeat([]byte(library), 5_000)...)
		name, err := texdepot.New(dir).Store(image, "image/ktx2")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			t.Fatalf("%s: the image is not packed", library)
		}
		prefix, _, _ := strings.Cut(library, ",")
		path := "/api/" + prefix + "/" + name
		rec := get(t, h, path, nil)
		if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), image) || !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("%s: %d with %d bytes of %d, %v", path, rec.Code, rec.Body.Len(), len(image), rec.Header())
		}
		if part := get(t, h, path, map[string]string{"Range": "bytes=80-89"}); part.Code != http.StatusPartialContent || !bytes.Equal(part.Body.Bytes(), image[80:90]) {
			t.Errorf("%s: a range answered %d %q", path, part.Code, part.Body.String())
		}
		body, _ := json.Marshal(bundleRequest{Files: []string{prefix + "/" + name}})
		rec = httptest.NewRecorder()
		h.handleBundle(rec, httptest.NewRequest(http.MethodPost, "/api/bundle", bytes.NewReader(body)))
		answer := rec.Body.Bytes()
		size := int(binary.LittleEndian.Uint32(answer))
		var header bundleHeader
		if err := json.Unmarshal(answer[4:4+size], &header); err != nil || header.Status != http.StatusOK || header.Size != int64(len(image)) || !bytes.Equal(answer[4+size:], image) {
			t.Errorf("%s in a bundle: %+v and %d bytes (%v)", name, header, len(answer)-4-size, err)
		}
	}
}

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
		f, err := texdepot.Open(full)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		req := httptest.NewRequest(http.MethodGet, "/api/weapons/"+name, nil)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		rec := httptest.NewRecorder()
		serveLibraryContent(rec, req, name, f)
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
