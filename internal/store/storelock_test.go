// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// twoInstalls opens two data folders over one shared match store.
func twoInstalls(t *testing.T) (a, b *Root) {
	t.Helper()
	shared := filepath.Join(t.TempDir(), "shared-matches")
	a, err := Open(filepath.Join(t.TempDir(), "data-a"), shared)
	if err != nil {
		t.Fatal(err)
	}
	b, err = Open(filepath.Join(t.TempDir(), "data-b"), shared)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.ReleaseStore(); b.ReleaseStore() })
	return a, b
}

// TestStoreLockSecondHandleFails — the second install's lock fails and names the first holder.
func TestStoreLockSecondHandleFails(t *testing.T) {
	a, b := twoInstalls(t)
	if h, err := a.LockStore(0); err != nil || h != nil {
		t.Fatalf("first lock: holder %v err %v", h, err)
	}
	h, err := b.LockStore(0)
	if err != nil || h == nil {
		t.Fatalf("second lock: holder %v err %v, want the first holder", h, err)
	}
	if h.PID != os.Getpid() || h.DataDir != a.Dir() || h.Since.IsZero() {
		t.Fatalf("holder %+v, want pid %d data %s", h, os.Getpid(), a.Dir())
	}
	if why := h.Reason(); !strings.Contains(why, "in use by another copy of Hindsight") || !strings.Contains(why, a.Dir()) {
		t.Fatalf("reason %q", why)
	}
	if b.LockedBy() == nil || a.LockedBy() != nil {
		t.Fatalf("lockedBy a=%v b=%v", a.LockedBy(), b.LockedBy())
	}
}

// TestStoreLockedRefusesWrites — the read-only install writes nothing into the store (match
// files, match.json, the index), still lists the matches, and may still write outside it.
func TestStoreLockedRefusesWrites(t *testing.T) {
	a, b := twoInstalls(t)
	if _, err := a.LockStore(0); err != nil {
		t.Fatal(err)
	}
	replay, _ := a.MatchReplayPath("abcd1234")
	if err := a.WriteFile(replay, []byte("x")); err != nil {
		t.Fatal(err)
	}
	if err := a.SaveMatchMeta("abcd1234", Match{MatchID: "abcd1234"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(a.indexPath()); err != nil {
		t.Fatalf("holder wrote no index: %v", err)
	}
	if h, _ := b.LockStore(0); h == nil {
		t.Fatal("second install took the lock")
	}
	other, _ := b.MatchReplayPath("ef01")
	err := b.WriteFile(other, []byte("x"))
	var locked *StoreLockedError
	if !errors.Is(err, ErrStoreLocked) || !errors.As(err, &locked) || locked.Holder.DataDir != a.Dir() {
		t.Fatalf("write into a held store: %v", err)
	}
	if err := b.SaveMatchMeta("abcd1234", Match{MatchID: "abcd1234", MapName: "changed"}); !errors.Is(err, ErrStoreLocked) {
		t.Fatalf("SaveMatchMeta: %v", err)
	}
	if err := b.WriteFile(filepath.Join(b.MapsDir(), "m.glb"), []byte("x")); err != nil {
		t.Fatalf("write outside the store: %v", err)
	}
	// Its index rebuild reads but never writes: remove the holder's index, list from b.
	before, _ := os.ReadFile(a.indexPath())
	if err := os.Remove(a.indexPath()); err != nil {
		t.Fatal(err)
	}
	ms, err := b.ListMatches()
	if err != nil || len(ms) != 1 {
		t.Fatalf("read-only listing: %v %v", ms, err)
	}
	if _, err := os.Stat(a.indexPath()); !os.IsNotExist(err) {
		t.Fatalf("read-only install wrote the index (before %d bytes): %v", len(before), err)
	}
}

// TestStoreLockReleasedOnClose — once the holder lets go, the other install takes the lock
// (and becomes writable).
func TestStoreLockReleasedOnClose(t *testing.T) {
	a, b := twoInstalls(t)
	if _, err := a.LockStore(0); err != nil {
		t.Fatal(err)
	}
	if h, _ := b.LockStore(0); h == nil {
		t.Fatal("second install took a held lock")
	}
	a.ReleaseStore()
	if h, err := b.LockStore(0); err != nil || h != nil {
		t.Fatalf("after release: holder %v err %v", h, err)
	}
	if b.LockedBy() != nil {
		t.Fatal("still read-only after taking the lock")
	}
	if h := ReadStoreHolder(b.MatchesDir()); h.DataDir != b.Dir() {
		t.Fatalf("lock file names %+v, want data %s", h, b.Dir())
	}
}

// TestStoreLockWaitTakesAfterRelease — a restart's wait gets the lock once the copy it
// replaces lets go.
func TestStoreLockWaitTakesAfterRelease(t *testing.T) {
	a, b := twoInstalls(t)
	if _, err := a.LockStore(0); err != nil {
		t.Fatal(err)
	}
	time.AfterFunc(300*time.Millisecond, a.ReleaseStore)
	start := time.Now()
	h, err := b.LockStore(5 * time.Second)
	if err != nil || h != nil {
		t.Fatalf("restart wait: holder %v err %v after %v", h, err, time.Since(start))
	}
	if b.LockedBy() != nil {
		t.Fatal("restarted copy is read-only")
	}
}
