// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// TestRenameRetryWaitsOutBusyDestination — a rename refused while the destination is held
// succeeds once it is let go, within the bounded retry; another error is not retried.
func TestRenameRetryWaitsOutBusyDestination(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("the busy rename is a Windows answer")
	}
	dir := t.TempDir()
	dst := filepath.Join(dir, "replay.json.gz")
	if err := os.WriteFile(dst, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	held, err := os.Open(dst) // Go opens without FILE_SHARE_DELETE: a rename over it is refused
	if err != nil {
		t.Fatal(err)
	}
	time.AfterFunc(150*time.Millisecond, func() { _ = held.Close() })
	if err := WriteFileAtomic(dst, []byte("new")); err != nil {
		t.Fatalf("write over a briefly held file: %v", err)
	}
	if got, _ := os.ReadFile(dst); string(got) != "new" {
		t.Fatalf("content %q, want new", got)
	}

	calls := 0
	renameFn = func(string, string) error { calls++; return &os.LinkError{Op: "rename", Err: os.ErrNotExist} }
	t.Cleanup(func() { renameFn = os.Rename })
	if err := renameRetry("a", "b"); !errors.Is(err, os.ErrNotExist) || calls != 1 {
		t.Fatalf("other error: %v after %d calls, want one call", err, calls)
	}
}

// TestDerivedDocumentsPerRevision — two decoder revisions write their documents side by side
// in one match folder, each reads its own, and a match with only the plain name (an earlier
// build) reads that one.
func TestDerivedDocumentsPerRevision(t *testing.T) {
	root, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { DocumentRevision = "" })
	plain, _ := root.MatchReplayWritePath("abcd") // DocumentRevision "": the plain name
	if filepath.Base(plain) != "replay.json.gz" {
		t.Fatalf("plain write path %s", plain)
	}
	if err := root.WriteFile(plain, []byte("legacy")); err != nil {
		t.Fatal(err)
	}
	for _, rev := range []string{"r1", "r2"} {
		DocumentRevision = rev
		if p, _ := root.MatchReplayPath("abcd"); p != plain {
			t.Fatalf("rev %s before its own write reads %s, want the plain file", rev, p)
		}
		w, _ := root.MatchReplayWritePath("abcd")
		if filepath.Base(w) != "replay."+rev+".json.gz" {
			t.Fatalf("rev %s writes %s", rev, w)
		}
		if err := root.WriteFile(w, []byte(rev)); err != nil {
			t.Fatal(err)
		}
		ev, _ := root.MatchDocWritePath("abcd", "events.json")
		if filepath.Base(ev) != "events."+rev+".json" {
			t.Fatalf("rev %s events %s", rev, ev)
		}
	}
	for _, rev := range []string{"r1", "r2"} {
		DocumentRevision = rev
		p, _ := root.MatchReplayPath("abcd")
		if got, _ := os.ReadFile(p); string(got) != rev {
			t.Fatalf("rev %s reads %q from %s", rev, got, p)
		}
	}
	if got, _ := os.ReadFile(plain); string(got) != "legacy" {
		t.Fatalf("plain file overwritten: %q", got)
	}
}
