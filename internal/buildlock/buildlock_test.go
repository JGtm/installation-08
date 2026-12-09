// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package buildlock

import (
	"context"
	"errors"
	"testing"
	"time"
)

// TestAcquireWaitsForHolder — a second taker of the same key waits until the first lets go and
// says it waited; another key is free at once; a cancelled wait gives up.
func TestAcquireWaitsForHolder(t *testing.T) {
	dir := t.TempDir()
	ctx := context.Background()
	release, waited, err := Acquire(ctx, dir, "map:aquarius@high")
	if err != nil || waited {
		t.Fatalf("first take: waited %v err %v", waited, err)
	}
	other, waited, err := Acquire(ctx, dir, "weapons")
	if err != nil || waited {
		t.Fatalf("another key: waited %v err %v", waited, err)
	}
	other()

	short, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	if _, _, err := Acquire(short, dir, "map:aquarius@high"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("held key with a short wait: %v, want the deadline", err)
	}

	time.AfterFunc(300*time.Millisecond, release)
	start := time.Now()
	second, waited, err := Acquire(ctx, dir, "map:aquarius@high")
	if err != nil || !waited {
		t.Fatalf("second take: waited %v err %v", waited, err)
	}
	if d := time.Since(start); d < 250*time.Millisecond {
		t.Fatalf("second take did not wait (%v)", d)
	}
	second()
}

// TestFileName — a key becomes a safe file name.
func TestFileName(t *testing.T) {
	if got := FileName(`recode:ab-12/..\x`); got != "recode_ab-12_.._x.lock" {
		t.Fatalf("FileName = %q", got)
	}
}
