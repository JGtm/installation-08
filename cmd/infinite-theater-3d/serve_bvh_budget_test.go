// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// serve_bvh_budget_test.go — the ray-index uploads share one memory budget: past it a PUT is
// refused with 503 and a Retry-After, and the bytes come back when an upload ends.

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func putSized(h http.Handler, path string, body io.Reader, size int64) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPut, path, body)
	req.ContentLength = size
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestBVHPutsShareAGlobalBudget(t *testing.T) {
	oldBudget, oldMax := bvhUploadBudget, maxBVHSidecarBytes
	bvhUploadBudget, maxBVHSidecarBytes = 150, 100
	t.Cleanup(func() { bvhUploadBudget, maxBVHSidecarBytes = oldBudget, oldMax })

	h := newTestHandlers(newFakeStore(t), nil)
	pr, pw := io.Pipe()
	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- putSized(h, "/api/matches/abc/mesh/bvh", pr, 100) }()
	waitForSetup(t, "first upload reserved", func() bool { return bvhUploads.inUse() == 100 })

	rec := putSized(h, "/api/matches/abc/mesh/bvh", io.LimitReader(zeros{}, 100), 100)
	if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("second upload = %d (Retry-After %q), want 503 with Retry-After", rec.Code, rec.Header().Get("Retry-After"))
	}
	if n := bvhUploads.inUse(); n != 100 {
		t.Fatalf("a refused upload left %d bytes reserved, want 100", n)
	}

	_, _ = pw.Write(make([]byte, 100))
	_ = pw.Close()
	select {
	case r := <-first:
		if r.Code != http.StatusOK {
			t.Fatalf("first upload = %d, want 200", r.Code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("first upload did not end")
	}
	if n := bvhUploads.inUse(); n != 0 {
		t.Fatalf("%d bytes still reserved after the uploads ended", n)
	}
	if rec := putSized(h, "/api/matches/abc/mesh/bvh", io.LimitReader(zeros{}, 100), 100); rec.Code != http.StatusOK {
		t.Fatalf("upload after the budget came back = %d, want 200", rec.Code)
	}
}

// An upload that does not announce its size reserves the whole cap.
func TestBVHPutWithoutLengthReservesTheCap(t *testing.T) {
	oldBudget, oldMax := bvhUploadBudget, maxBVHSidecarBytes
	bvhUploadBudget, maxBVHSidecarBytes = 150, 100
	t.Cleanup(func() { bvhUploadBudget, maxBVHSidecarBytes = oldBudget, oldMax })

	h := newTestHandlers(newFakeStore(t), nil)
	pr, pw := io.Pipe()
	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- putSized(h, "/api/matches/abc/mesh/bvh", pr, -1) }()
	waitForSetup(t, "unsized upload reserved", func() bool { return bvhUploads.inUse() == 100 })
	if rec := putSized(h, "/api/matches/abc/mesh/bvh", io.LimitReader(zeros{}, 60), 60); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("upload beside an unsized one = %d, want 503", rec.Code)
	}
	_ = pw.Close()
	<-first
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}
