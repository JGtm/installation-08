// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// TestStoreLockedRefusesFetchAndMove — a server whose match store another install holds lists
// it, says who holds it, and refuses a fetch, a move and a use with the reason.
func TestStoreLockedRefusesFetchAndMove(t *testing.T) {
	restarts := stubRestart(t)
	holder := newFakeStore(t)
	if h, err := holder.LockStore(0); err != nil || h != nil {
		t.Fatalf("holder lock: %v %v", h, err)
	}
	t.Cleanup(holder.ReleaseStore)
	root, err := store.Open(filepath.Join(t.TempDir(), "data-b"), holder.MatchesDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(root.ReleaseStore)
	if h, _ := root.LockStore(0); h == nil {
		t.Fatal("second install took the lock")
	}
	h := newTestHandlers(root, nil)
	h.matchStore.dataDir = root.Dir()
	h.matchStore.loc = store.MatchesLocation{Dir: root.MatchesDir(), Source: store.SourceSetting}

	code, st := storeRequest(t, h, "GET", "/api/match-store", nil)
	by, _ := st["storeLockedBy"].(map[string]any)
	if code != 200 || by == nil || by["dataDir"] != holder.Dir() || st["matches"] != float64(1) {
		t.Fatalf("state %d %v", code, st)
	}
	want := "in use by another copy of Hindsight (data folder " + holder.Dir()
	code, out := storeRequest(t, h, "POST", "/api/matches/abcd1234/fetch", nil)
	if msg, _ := out["error"].(string); code != 409 || !strings.Contains(msg, want) {
		t.Fatalf("fetch %d %v", code, out)
	}
	empty := t.TempDir()
	for _, path := range []string{"/api/match-store/move", "/api/match-store/use"} {
		code, out := storeRequest(t, h, "POST", path, map[string]string{"path": empty})
		if msg, _ := out["error"].(string); code != 409 || !strings.Contains(msg, want) {
			t.Fatalf("%s %d %v", path, code, out)
		}
	}
	if restarts.Load() != 0 {
		t.Fatal("a refused change restarted the app")
	}
}
