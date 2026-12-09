// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"encoding/json"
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

// olderBuild holds the store's lock the way a build before the shared lock did: exclusively,
// with its holder record written.
func olderBuild(t *testing.T, matches, dataDir string) *os.File {
	t.Helper()
	f, err := os.OpenFile(filepath.Join(matches, StoreLockName), os.O_RDWR|os.O_CREATE, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if err := lockExclusive(f); err != nil {
		_ = f.Close()
		t.Fatalf("older build's exclusive lock: %v", err)
	}
	raw, _ := json.Marshal(StoreHolder{PID: os.Getpid(), DataDir: dataDir, Since: time.Now()})
	_ = f.Truncate(0)
	_, _ = f.WriteAt(append(raw, '\n'), 0)
	t.Cleanup(func() { _ = unlockExclusive(f); _ = f.Close() })
	return f
}

// TestStoreLockSharedBothWrite — two current copies (two build variants over one match store)
// both hold the lock and both write: a match each saves shows in the other's listing.
func TestStoreLockSharedBothWrite(t *testing.T) {
	a, b := twoInstalls(t)
	if h, err := a.LockStore(0); err != nil || h != nil {
		t.Fatalf("first lock: holder %v err %v", h, err)
	}
	if h, err := b.LockStore(0); err != nil || h != nil {
		t.Fatalf("second lock: holder %v err %v, want shared", h, err)
	}
	if a.LockedBy() != nil || b.LockedBy() != nil {
		t.Fatalf("lockedBy a=%v b=%v", a.LockedBy(), b.LockedBy())
	}
	if err := a.SaveMatchMeta("abcd1234", Match{MatchID: "abcd1234"}); err != nil {
		t.Fatal(err)
	}
	if err := b.SaveMatchMeta("ef015678", Match{MatchID: "ef015678"}); err != nil {
		t.Fatal(err)
	}
	for name, r := range map[string]*Root{"a": a, "b": b} {
		ms, err := r.ListMatches()
		if err != nil || len(ms) != 2 {
			t.Fatalf("%s lists %d matches (%v), want both", name, len(ms), err)
		}
	}
}

// TestStoreSoleHolder — a copy is alone only while no other copy holds the store; the check
// leaves its own shared lock in place.
func TestStoreSoleHolder(t *testing.T) {
	a, b := twoInstalls(t)
	if _, err := a.LockStore(0); err != nil {
		t.Fatal(err)
	}
	if !a.SoleHolder() {
		t.Fatal("a alone, SoleHolder false")
	}
	if _, err := b.LockStore(0); err != nil {
		t.Fatal(err)
	}
	if a.SoleHolder() || b.SoleHolder() {
		t.Fatal("two holders, SoleHolder true")
	}
	b.ReleaseStore()
	if !a.SoleHolder() {
		t.Fatal("b released, a not alone")
	}
	if a.LockedBy() != nil {
		t.Fatal("the check left a read-only")
	}
}

// TestStoreLockedRefusesWrites — a copy that finds an older build holding the store
// exclusively writes nothing into it, still lists the matches, and may write outside it.
func TestStoreLockedRefusesWrites(t *testing.T) {
	a, b := twoInstalls(t)
	if _, err := a.LockStore(0); err != nil {
		t.Fatal(err)
	}
	if err := a.SaveMatchMeta("abcd1234", Match{MatchID: "abcd1234"}); err != nil {
		t.Fatal(err)
	}
	a.ReleaseStore()
	olderBuild(t, a.MatchesDir(), a.Dir())
	if h, _ := b.LockStore(0); h == nil || h.DataDir != a.Dir() {
		t.Fatalf("lock beside an older build's: holder %v, want it named", h)
	}
	other, _ := b.MatchReplayPath("ef01")
	err := b.WriteFile(other, []byte("x"))
	var locked *StoreLockedError
	if !errors.Is(err, ErrStoreLocked) || !errors.As(err, &locked) || locked.Holder.DataDir != a.Dir() {
		t.Fatalf("write into a held store: %v", err)
	}
	if why := locked.Holder.Reason(); !strings.Contains(why, "in use by another copy of Hindsight") {
		t.Fatalf("reason %q", why)
	}
	if err := b.WriteFile(filepath.Join(b.MapsDir(), "m.glb"), []byte("x")); err != nil {
		t.Fatalf("write outside the store: %v", err)
	}
	if ms, err := b.ListMatches(); err != nil || len(ms) != 1 {
		t.Fatalf("read-only listing: %v %v", ms, err)
	}
	if b.SoleHolder() {
		t.Fatal("read-only copy reports itself alone")
	}
}

// TestStoreLockWaitTakesAfterRelease — a restart's wait gets the lock once an exclusive holder
// lets go.
func TestStoreLockWaitTakesAfterRelease(t *testing.T) {
	a, b := twoInstalls(t)
	f := olderBuild(t, a.MatchesDir(), a.Dir())
	time.AfterFunc(300*time.Millisecond, func() { _ = unlockExclusive(f) })
	start := time.Now()
	h, err := b.LockStore(5 * time.Second)
	if err != nil || h != nil {
		t.Fatalf("restart wait: holder %v err %v after %v", h, err, time.Since(start))
	}
	if b.LockedBy() != nil {
		t.Fatal("restarted copy is read-only")
	}
}
