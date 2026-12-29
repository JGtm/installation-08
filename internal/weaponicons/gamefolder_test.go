// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"context"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// TestBuildsReadOnlyTheGivenGameFolder: a build told which game folder to read never reads another
// install. The folder given is empty and the detected one is not: nothing may be found.
func TestBuildsReadOnlyTheGivenGameFolder(t *testing.T) {
	detected := t.TempDir()
	t.Setenv(himap.DeployRootEnv, detected)
	var asked []string
	old := listModules
	listModules = func(root, only string) []string { asked = append(asked, root); return nil }
	t.Cleanup(func() { listModules = old })

	given := t.TempDir()
	_, _, _ = Build(context.Background(), given, t.TempDir())
	_, _, _, _ = BuildHud(context.Background(), given, t.TempDir())
	_, _ = AtlasImages(given, 1, 1)
	if len(asked) != 3 {
		t.Fatalf("indexes built: %d, want 3", len(asked))
	}
	for _, root := range asked {
		if root != given {
			t.Errorf("read %s, want the given folder %s (detected: %s)", root, given, detected)
		}
	}
}
