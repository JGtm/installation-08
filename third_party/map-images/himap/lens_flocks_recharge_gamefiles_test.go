//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

package himap

import (
	"path/filepath"
	"testing"
)

// TestLensFlaresFlocksRecharge counts Recharge's (sgh_blueprint) placed lens flares and flocks
// against the installed game, as infinite-library's lens_scenario_gamefiles_test.go and
// flocks_scenario_gamefiles_test.go pin them: infinite-library's LitLensFlaresScenario found 91
// lens flares on Recharge (pinned 2026-11-26); Recharge does not appear in infinite-library's
// flock-bearing level list (TestFlocksScenario), so its flock count is logged, not asserted.
func TestLensFlaresFlocksRecharge(t *testing.T) {
	levels, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	chemin := filepath.Join(levels, "sgh_blueprint", "sgh_blueprint-rtx-new.module")
	lenses, err := LitLensFlaresScenario(chemin)
	if err != nil {
		t.Fatal(err)
	}
	var placed int
	for _, l := range lenses {
		if l.Lens != 0 {
			placed++
		}
	}
	t.Logf("%d lens flare records, %d with a placed reference", len(lenses), placed)
	if placed != 91 {
		t.Fatalf("%d placed lens flares, want 91 (infinite-library, pinned 2026-11-26)", placed)
	}

	flocks, err := LitFlocksScenario(chemin)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d placed flocks (infinite-library does not list Recharge among its flock-bearing levels)", len(flocks))
}
