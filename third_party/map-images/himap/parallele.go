// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d): parallele.go runs the pieces of a map's build that need nothing
// of each other side by side.
package himap

import (
	"fmt"
	"runtime"
	"runtime/debug"
	"sync"
	"sync/atomic"
)

// enParallele calls fn for each i in [0, n), the lowest first, on as many goroutines as the process may
// run at once (GOMAXPROCS), and returns once every call has. A call that panics (a damaged game file)
// stops the rest, and the panic goes on in the caller, where the build can recover it: left on its own
// goroutine it would end the process.
func enParallele(n int, fn func(i int)) {
	workers := min(runtime.GOMAXPROCS(0), n)
	if workers <= 1 {
		for i := range n {
			fn(i)
		}
		return
	}
	var next atomic.Int64
	var failed atomic.Pointer[string]
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			defer func() {
				if r := recover(); r != nil {
					what := fmt.Sprintf("%v\n%s", r, debug.Stack())
					failed.CompareAndSwap(nil, &what)
					next.Store(int64(n))
				}
			}()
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
	if what := failed.Load(); what != nil {
		panic(*what)
	}
}
