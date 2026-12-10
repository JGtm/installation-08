// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/internal/store"
)

func savedTestHandlers(t *testing.T) serverHandlers {
	t.Helper()
	root, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return serverHandlers{root: root, saved: newSavedList(root.Dir())}
}

func savedDo(t *testing.T, h serverHandlers, method, path, body string) (int, string) {
	t.Helper()
	mux := h.buildMux()
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
	return rec.Code, rec.Body.String()
}

func TestSavedRoutesRoundTrip(t *testing.T) {
	h := savedTestHandlers(t)
	const a = "aaaaaaaa-0000-0000-0000-000000000001"
	const b = "bbbbbbbb-0000-0000-0000-000000000002"
	if code, body := savedDo(t, h, http.MethodGet, "/api/saved", ""); code != 200 || strings.TrimSpace(body) != "[]" {
		t.Fatalf("empty list: %d %s", code, body)
	}
	if code, body := savedDo(t, h, http.MethodPut, "/api/saved/"+a, `{"map":"Live Fire","modeName":"Slayer","modeCategory":"Ranked","time":"2026-12-01T10:00:00Z"}`); code != 200 {
		t.Fatalf("put a: %d %s", code, body)
	}
	time.Sleep(2 * time.Millisecond)
	if code, body := savedDo(t, h, http.MethodPut, "/api/saved/"+b, `{"map":"Recharge"}`); code != 200 {
		t.Fatalf("put b: %d %s", code, body)
	}
	// Saving a again refreshes its summary and keeps its place (saved-at).
	if code, body := savedDo(t, h, http.MethodPut, "/api/saved/"+a, `{"score":"50 - 47","result":"Victory"}`); code != 200 {
		t.Fatalf("put a again: %d %s", code, body)
	}
	code, body := savedDo(t, h, http.MethodGet, "/api/saved", "")
	if code != 200 {
		t.Fatalf("list: %d %s", code, body)
	}
	var list []savedMatch
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0].MatchID != b || list[1].MatchID != a {
		t.Fatalf("want newest saved first [b a], got %+v", list)
	}
	if list[1].Map != "Live Fire" || list[1].Score != "50 - 47" || list[1].ModeCategory != "Ranked" {
		t.Fatalf("refresh lost or missed fields: %+v", list[1])
	}
	if _, err := os.Stat(filepath.Join(h.root.Dir(), savedFileName)); err != nil {
		t.Fatalf("saved file: %v", err)
	}
	if code, _ := savedDo(t, h, http.MethodDelete, "/api/saved/"+a, ""); code != 200 {
		t.Fatalf("delete a: %d", code)
	}
	if code, _ := savedDo(t, h, http.MethodDelete, "/api/saved/"+a, ""); code != 404 {
		t.Fatalf("delete a again: %d, want 404", code)
	}
	_, body = savedDo(t, h, http.MethodGet, "/api/saved", "")
	if !strings.Contains(body, b) || strings.Contains(body, a) {
		t.Fatalf("after delete: %s", body)
	}
}

func TestSavedRoutesRefuseBadInput(t *testing.T) {
	h := savedTestHandlers(t)
	if code, _ := savedDo(t, h, http.MethodPut, "/api/saved/not..an_id", ""); code != 400 {
		t.Fatalf("bad id: %d", code)
	}
	if code, _ := savedDo(t, h, http.MethodPut, "/api/saved/abc", "{nope"); code != 400 {
		t.Fatalf("bad body: %d", code)
	}
	// A list that does not parse is never overwritten.
	path := filepath.Join(h.root.Dir(), savedFileName)
	if err := os.WriteFile(path, []byte("{broken"), 0o644); err != nil {
		t.Fatal(err)
	}
	if code, _ := savedDo(t, h, http.MethodPut, "/api/saved/abc", ""); code != 500 {
		t.Fatalf("put over a broken list: %d", code)
	}
	if raw, _ := os.ReadFile(path); string(raw) != "{broken" {
		t.Fatalf("broken list was overwritten: %q", raw)
	}
}

func TestSavedRemoveOriginalsKeepsOnlyCopy(t *testing.T) {
	h := savedTestHandlers(t)
	const kept = "cccccccc-0000-0000-0000-000000000003"
	const gone = "dddddddd-0000-0000-0000-000000000004"
	if _, err := h.saved.Put(savedMatch{MatchID: kept}, time.Now()); err != nil {
		t.Fatal(err)
	}
	old := t.TempDir()
	for _, id := range []string{kept, gone} {
		dir := filepath.Join(old, store.HeldDirName, id)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "match.json"), []byte("{}"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	res, err := store.RemoveHeldOriginalsKeeping(old, h.savedProtects())
	if err != nil {
		t.Fatal(err)
	}
	if res.Removed != 1 || len(res.Left) != 1 || !strings.HasPrefix(res.Left[0], kept) {
		t.Fatalf("want the unsaved original removed and the saved one kept, got %+v", res)
	}
	if _, err := os.Stat(filepath.Join(old, store.HeldDirName, kept)); err != nil {
		t.Fatalf("saved original was removed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(old, store.HeldDirName, gone)); !os.IsNotExist(err) {
		t.Fatalf("unsaved original still there: %v", err)
	}
}
