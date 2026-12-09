// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/meshbuild"
)

func TestSetupRankedMapKeys(t *testing.T) {
	if len(rankedMaps) != 11 {
		t.Fatalf("got %d ranked maps, want 11", len(rankedMaps))
	}
	seen := map[string]bool{}
	for _, m := range rankedMaps {
		if seen[m.meshKey()] {
			t.Errorf("duplicate mesh key %q", m.meshKey())
		}
		seen[m.meshKey()] = true
		if m.needsMatch != meshbuild.IsForgeCanvas(m.module) {
			t.Errorf("%s: needsMatch = %v for module %s", m.label, m.needsMatch, m.module)
		}
		if m.needsMatch && m.meshKey() != m.assetID {
			t.Errorf("%s: Forge mesh must use its asset ID", m.label)
		}
		if !m.needsMatch && m.meshKey() != m.module {
			t.Errorf("%s: native mesh must use its module", m.label)
		}
	}
}
