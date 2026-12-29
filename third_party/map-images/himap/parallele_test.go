// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d): added with parallele.go.
package himap

import (
	"runtime"
	"strings"
	"testing"
)

// A piece that panics on a damaged game file has to reach the caller, where the build recovers it.
func TestEnParallelePanicReachesTheCaller(t *testing.T) {
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(4))
	defer func() {
		if r, _ := recover().(string); !strings.Contains(r, "damaged piece") {
			t.Errorf("the caller recovered %q", r)
		}
	}()
	enParallele(100, func(i int) {
		if i == 7 {
			panic("damaged piece")
		}
	})
	t.Error("enParallele returned as if every piece were done")
}
