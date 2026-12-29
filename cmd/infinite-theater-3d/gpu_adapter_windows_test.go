// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"slices"
	"testing"
)

// TestDXGIAdaptersFastest — on the machine the test runs on, Windows' fastest card is one of the cards
// it lists (a wrong vtable slot would fail or crash here).
func TestDXGIAdaptersFastest(t *testing.T) {
	list, err := dxgiAdapters{}.adapters()
	if err != nil || len(list) == 0 {
		t.Skipf("no hardware adapter here (%v)", err)
	}
	a, err := dxgiAdapters{}.fastest()
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%s, of %s", a, adapterNames(list))
	if !slices.Contains(list, a) {
		t.Errorf("fastest = %s, not one of %s", a, adapterNames(list))
	}
}
