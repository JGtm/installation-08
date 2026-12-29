// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package meshjobs

import (
	"context"
	"testing"
)

// An awaited build dropped from the queue gives the machine's share back at once, not at the end of
// the next build.
func TestDroppedAwaitedBuildGivesTheShareBack(t *testing.T) {
	r, err := New(func(context.Context, string, string, string) (BuildResult, error) { return BuildResult{}, nil },
		"", func(string) bool { return false })
	if err != nil {
		t.Fatal(err)
	}
	waited := false
	r.share = func(on bool) { waited = on }
	r.EnqueueFirst("awaited") // the pump is not started: the build stays queued
	if !waited {
		t.Fatal("an awaited build in the queue gives no share")
	}
	all := func(string) bool { return true }
	if !r.Exclusive(all, all, func(string) {}) {
		t.Fatal("Exclusive refused with no running build")
	}
	if waited {
		t.Error("the share is still given after the awaited build left the queue")
	}
}
