// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapmesh

import (
	"context"
	"testing"
)

// A part of the lighting that panics on a damaged game file is dropped; the others are still read.
func TestLightingPartPanicIsDropped(t *testing.T) {
	l := &lighting{ctx: context.Background()}
	read := false
	l.part(func() {
		var data []byte
		_ = data[len(l.t.Key)]
	})
	l.part(func() { read = true })
	l.wait()
	if !read {
		t.Error("the readable part was not read")
	}
}
