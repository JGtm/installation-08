// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"bytes"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"testing"
)

// TestWeaponCoatMissManyAtOnce: requests that meet the same reasons at the same moment each log a
// reason once and leave the process running (a plain map ended it: "concurrent map writes").
func TestWeaponCoatMissManyAtOnce(t *testing.T) {
	var out bytes.Buffer
	was := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&out, nil)))
	defer slog.SetDefault(was)

	const reasons, requests = 200, 16
	name := func(r int) string { return fmt.Sprintf("test reason %03d.", r) }
	defer func() {
		for r := range reasons {
			weaponCoatMissLogged.Delete(name(r))
		}
	}()
	start := make(chan struct{})
	var all sync.WaitGroup
	for range requests {
		all.Go(func() {
			<-start
			for r := range reasons {
				logWeaponCoatMiss("core", name(r), "detail")
			}
		})
	}
	close(start)
	all.Wait()
	for r := range reasons {
		if n := strings.Count(out.String(), name(r)); n != 1 {
			t.Errorf("%s logged %d times, want 1", name(r), n)
		}
	}
}
