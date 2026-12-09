// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"encoding/json"
	"strings"
	"testing"
)

// TestDeployedModelsTable: the families the view looks up (placement kinds sensor and seeker, by the
// replay labels' family names) and the thrown devices' proj tags (docs/TODO.md, libtool tree).
func TestDeployedModelsTable(t *testing.T) {
	want := map[string]string{"sensor": "proj149cabec", "threat_seeker": "proj452c58b1"}
	if len(deployedProjectiles) != len(want) {
		t.Fatalf("deployedProjectiles has %d entries, want %d", len(deployedProjectiles), len(want))
	}
	for _, d := range deployedProjectiles {
		if got := ProjectileKey(d.proj); got != want[d.family] {
			t.Errorf("%s: key %s, want %s", d.family, got, want[d.family])
		}
		if !projectileKeyValid(ProjectileKey(d.proj)) {
			t.Errorf("%s: key %s is not a valid projectile key", d.family, ProjectileKey(d.proj))
		}
	}
}

// TestDeployedModelsAlwaysWritten: a new index writes deployed_models, empty included.
func TestDeployedModelsAlwaysWritten(t *testing.T) {
	b, err := json.Marshal(NewIndex(nil, generatorLibrary))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"deployed_models":{}`) {
		t.Errorf("index lacks an empty deployed_models: %s", b)
	}
}
