// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d): parallele.go runs the pieces of a map's build that need nothing
// of each other side by side.
package himap

import (
	"runtime"
	"sync"
	"sync/atomic"
)

// enParallele calls fn for each i in [0, n), the lowest first, on as many goroutines as the process may
// run at once (GOMAXPROCS), and returns once every call has.
func enParallele(n int, fn func(i int)) {
	workers := min(runtime.GOMAXPROCS(0), n)
	if workers <= 1 {
		for i := range n {
			fn(i)
		}
		return
	}
	var next atomic.Int64
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			for {
				i := int(next.Add(1)) - 1
				if i >= n {
					return
				}
				fn(i)
			}
		})
	}
	wg.Wait()
}
