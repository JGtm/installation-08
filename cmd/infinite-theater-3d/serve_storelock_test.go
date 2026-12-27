// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// TestStoreSharedRefusesMove — two current copies hold one match store together: the second is not
// read-only, and a move and a use are refused with the reason while the other is there
// (internal/store has the older build that holds a store alone).
func TestStoreSharedRefusesMove(t *testing.T) {
	restarts := stubRestart(t)
	other := newFakeStore(t)
	if h, err := other.LockStore(0); err != nil || h != nil {
		t.Fatalf("the other copy's lock: %v %v", h, err)
	}
	t.Cleanup(other.ReleaseStore)
	root, err := store.Open(filepath.Join(t.TempDir(), "data-b"), other.MatchesDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(root.ReleaseStore)
	if h, err := root.LockStore(0); err != nil || h != nil {
		t.Fatalf("this copy's lock: %v %v, want it shared", h, err)
	}
	h := newTestHandlers(root, nil)
	h.matchStore.dataDir = root.Dir()
	h.matchStore.loc = store.MatchesLocation{Dir: root.MatchesDir(), Source: store.SourceSetting}

	code, st := storeRequest(t, h, "GET", "/api/match-store", nil)
	if code != 200 || st["storeLockedBy"] != nil || st["matches"] != float64(1) {
		t.Fatalf("state %d %v", code, st)
	}
	empty := t.TempDir()
	for _, path := range []string{"/api/match-store/move", "/api/match-store/use"} {
		code, out := storeRequest(t, h, "POST", path, map[string]string{"path": empty})
		if msg, _ := out["error"].(string); code != 409 || msg != store.ErrStoreShared.Error() {
			t.Fatalf("%s %d %v", path, code, out)
		}
	}
	if restarts.Load() != 0 {
		t.Fatal("a refused change restarted the app")
	}
}
