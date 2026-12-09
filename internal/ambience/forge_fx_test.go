// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package ambience

import "testing"

func TestEmittersForModeDropsAbsentObjects(t *testing.T) {
	es := []Emitter{{Object: 1, Loop: "a"}, {Object: 2, Loop: "b", AbsentIn: []string{"", "ctf"}}}
	if got := EmittersForMode(es, ""); len(got) != 1 || got[0].Object != 1 {
		t.Fatalf("slayer: %+v", got)
	}
	if got := EmittersForMode(es, "koth"); len(got) != 2 {
		t.Fatalf("koth: %+v", got)
	}
}
