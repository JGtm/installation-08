// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
)

// A round runs every pass, adds up the models they wrote and answers a failure under its pass's name.
func TestRoundRunsEveryPass(t *testing.T) {
	var mu sync.Mutex
	announced := map[string]bool{}
	b := &libraryBuild{announce: func(name string) {
		mu.Lock()
		defer mu.Unlock()
		announced[name] = true
	}}
	var passes []pass
	for i := range 20 {
		passes = append(passes, pass{fmt.Sprintf("pass %d", i), func(_ context.Context, res *Result) error {
			res.wrote(int64(i))
			if i%2 == 0 {
				res.Skipped++
			}
			return nil
		}})
	}
	res := Result{Built: 3, Bytes: 1000}
	if err := b.round(t.Context(), "Passes", passes, &res); err != nil {
		t.Fatal(err)
	}
	if res.Built != 23 || res.Skipped != 10 || res.Bytes != 1190 || len(announced) != 20 {
		t.Errorf("res %+v, %d passes announced", res, len(announced))
	}
	broken := errors.New("no such tag")
	passes = append(passes, pass{"the broken one", func(context.Context, *Result) error { return broken }})
	if err := b.round(t.Context(), "Passes", passes, &res); !errors.Is(err, broken) || !strings.HasPrefix(err.Error(), "the broken one: ") {
		t.Errorf("a failed pass answered %v", err)
	}
}
