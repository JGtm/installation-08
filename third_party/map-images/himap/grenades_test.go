// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import "testing"

// TestRangGrenadeItem: each recharge pad item the films confirm maps to its grenade type rank
// (the film's order: 0 Frag, 1 Plasma, 2 Dynamo, 3 Spike); an unknown item has none.
func TestRangGrenadeItem(t *testing.T) {
	for _, c := range []struct {
		id   uint32
		rang int
		ok   bool
	}{
		{0x1d97ff3e, 0, true}, // Frag (Recharge Sneaky, Whirlpool)
		{0x02602f9d, 1, true}, // Plasma (Recharge Elevator, Hydro)
		{0xa0c7f064, 3, true}, // Spike (Live Fire pad 178, Streets pad 152)
		{0xdeadbeef, 0, false},
	} {
		r, ok := RangGrenadeItem(c.id)
		if ok != c.ok || (ok && r != c.rang) {
			t.Errorf("RangGrenadeItem(%08x) = %d, %v; want %d, %v", c.id, r, ok, c.rang, c.ok)
		}
	}
}
