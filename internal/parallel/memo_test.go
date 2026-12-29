// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package parallel

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"
)

// TestMemoMakesEachValueOnce — callers side by side share what one of them made, and one that
// fails, or finds nothing, leaves the next to try.
func TestMemoMakesEachValueOnce(t *testing.T) {
	var m Memo[uint32, int]
	if _, ok, err := m.Get(7, func() (int, bool, error) { return 1, false, errors.New("unreadable") }); ok || err == nil {
		t.Fatalf("a failed attempt: ok %v, err %v", ok, err)
	}
	if v, ok, err := m.Get(7, func() (int, bool, error) { return 1, false, nil }); ok || v != 0 || err != nil {
		t.Fatalf("an attempt with nothing: %d, ok %v, err %v", v, ok, err)
	}
	var made atomic.Int64
	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			if v, ok, err := m.Get(7, func() (int, bool, error) { return 40 + int(made.Add(1)), true, nil }); v != 41 || !ok || err != nil {
				t.Errorf("got %d, ok %v, err %v", v, ok, err)
			}
		})
	}
	wg.Wait()
	if made.Load() != 1 {
		t.Errorf("made %d times", made.Load())
	}
}
