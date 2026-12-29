// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

// TestFetchPlayerPauses: a throttled failure is retried after each pause and the retries are
// counted; a refusal a retry will not change (404, or no status) returns at once.
type statusError int

func (e statusError) Error() string { return "status" }

func TestFetchPlayerPauses(t *testing.T) {
	prev, prevStatus := fetchPlayerPauses, serviceStatus
	t.Cleanup(func() { fetchPlayerPauses, serviceStatus = prev, prevStatus })
	fetchPlayerPauses = []time.Duration{time.Millisecond, time.Millisecond}
	serviceStatus = func(err error) int {
		var s statusError
		if errors.As(err, &s) {
			return int(s)
		}
		return 0
	}
	say := func(string, ...any) {}

	calls, retries := 0, 0
	err := withPauses(context.Background(), say, "x", func() error {
		calls++
		if calls < 3 {
			return statusError(429)
		}
		return nil
	}, &retries)
	if err != nil || calls != 3 || retries != 2 {
		t.Fatalf("throttled then ok: err=%v calls=%d retries=%d", err, calls, retries)
	}

	calls = 0
	err = withPauses(context.Background(), say, "x", func() error { calls++; return statusError(404) }, nil)
	if err == nil || calls != 1 {
		t.Fatalf("404: err=%v calls=%d, want one call", err, calls)
	}

	calls = 0
	err = withPauses(context.Background(), say, "x", func() error { calls++; return errors.New("network") }, nil)
	if err == nil || calls != 1 {
		t.Fatalf("no status: err=%v calls=%d, want one call", err, calls)
	}

	if !throttled(429) || !throttled(503) || throttled(403) || throttled(0) {
		t.Fatal("throttled")
	}
}

// A match whose map file never came is not stored: the next run fetches it again. One that names no map
// needs none.
func TestMatchStoredNeedsItsMapFile(t *testing.T) {
	root := meshTestStore(t)
	const id = "00000000-0000-4000-8000-000000000001"
	p, err := root.MatchStatsPath(id)
	if err != nil {
		t.Fatal(err)
	}
	if matchStored(root, id) {
		t.Fatal("stored with no files")
	}
	write := func(name, body string) {
		t.Helper()
		if err := root.WriteFile(filepath.Join(filepath.Dir(p), name), []byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Base(p), `{"mapAssetId":"11111111-1111-4111-8111-111111111111"}`)
	if matchStored(root, id) {
		t.Error("stored without its map file")
	}
	write("map.mvar", "x")
	if !matchStored(root, id) {
		t.Error("not stored with its map file")
	}
	write(filepath.Base(p), `{}`)
	if !matchStored(root, id) {
		t.Error("a match that names no map is not stored")
	}
}
