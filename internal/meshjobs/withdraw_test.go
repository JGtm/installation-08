// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package meshjobs

import "testing"

// TestWithdrawQueued: a queued module leaves the queue, the ones behind it move up, and the
// runner no longer counts it as work it accepted (the overall fraction stays honest).
func TestWithdrawQueued(t *testing.T) {
	g := newGatedBuilds()
	r := gatedRunner(t, g)
	r.Enqueue("a")
	g.recv(t, "a")
	r.Enqueue("b")
	r.Enqueue("c")

	if !r.Withdraw("b") {
		t.Fatal("Withdraw of a queued module = false")
	}
	if s := r.Snapshot("b"); s.State != StateAbsent {
		t.Fatalf("b after Withdraw = %s, want absent", s.State)
	}
	if s := r.Snapshot("c"); s.State != StateQueued || s.QueuePosition != 1 {
		t.Fatalf("c = %s at %d, want queued first", s.State, s.QueuePosition)
	}
	if _, total := r.Progress(); total != 2 {
		t.Fatalf("accepted total = %d, want 2 (a and c)", total)
	}
	if r.Withdraw("b") {
		t.Fatal("a second Withdraw of the same module = true")
	}
	if r.Withdraw("never-seen") {
		t.Fatal("Withdraw of an unknown module = true")
	}
}

// TestWithdrawKeepsTheAwaitedHead: taking an awaited module out of the queue gives its place
// back, so the next awaited module still goes ahead of the background ones.
func TestWithdrawKeepsTheAwaitedHead(t *testing.T) {
	g := newGatedBuilds()
	r := gatedRunner(t, g)
	r.Enqueue("run")
	g.recv(t, "run")
	r.Enqueue("bg")
	r.EnqueueFirst("u1")
	if !r.Withdraw("u1") {
		t.Fatal("Withdraw of an awaited module = false")
	}
	r.EnqueueFirst("u2")
	if s := r.Snapshot("u2"); s.QueuePosition != 1 {
		t.Fatalf("u2 at %d, want 1", s.QueuePosition)
	}
	if s := r.Snapshot("bg"); s.QueuePosition != 2 {
		t.Fatalf("bg at %d, want 2", s.QueuePosition)
	}
}

// TestWithdrawActive: the running build is cancelled and reads cancelled once it has returned.
func TestWithdrawActive(t *testing.T) {
	g := newGatedBuilds()
	r := gatedRunner(t, g)
	r.Enqueue("a")
	g.recv(t, "a")
	if !r.Withdraw("a") {
		t.Fatal("Withdraw of the running module = false")
	}
	waitState(t, r, "a", StateCancelled)
}

// TestExclusive: with a busy active build nothing runs and nothing is dropped; otherwise the
// dropped modules leave the queue and fn sees the active module.
func TestExclusive(t *testing.T) {
	g := newGatedBuilds()
	r := gatedRunner(t, g)
	r.Enqueue("a")
	g.recv(t, "a")
	r.Enqueue("keep")
	r.Enqueue("drop")

	ran := r.Exclusive(func(string) bool { return true }, func(active string) bool { return active == "a" }, func(string) {
		t.Error("fn ran while the active build is busy")
	})
	if ran {
		t.Fatal("Exclusive ran over a busy build")
	}
	if s := r.Snapshot("drop"); s.State != StateQueued {
		t.Fatalf("drop = %s, want still queued after a refused Exclusive", s.State)
	}

	var seen string
	ran = r.Exclusive(func(m string) bool { return m == "drop" }, func(string) bool { return false }, func(active string) { seen = active })
	if !ran || seen != "a" {
		t.Fatalf("Exclusive = %v with active %q, want true and a", ran, seen)
	}
	if s := r.Snapshot("drop"); s.State != StateAbsent {
		t.Fatalf("drop = %s, want absent", s.State)
	}
	if s := r.Snapshot("keep"); s.State != StateQueued || s.QueuePosition != 1 {
		t.Fatalf("keep = %s at %d, want queued first", s.State, s.QueuePosition)
	}
}
