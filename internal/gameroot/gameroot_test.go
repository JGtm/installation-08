// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package gameroot

import (
	"path/filepath"
	"testing"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// TestDeployRootEnvironmentWins: the environment variable names the installation, and a value
// that points at nothing is an error, never a fallback to a detected install.
func TestDeployRootEnvironmentWins(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(himap.DeployRootEnv, dir)
	got, err := DeployRoot()
	if err != nil || got != dir {
		t.Fatalf("DeployRoot() = %q, %v; want %q", got, err, dir)
	}
	t.Setenv(himap.DeployRootEnv, filepath.Join(dir, "absent"))
	if got, err := DeployRoot(); err == nil {
		t.Fatalf("DeployRoot() = %q, nil; want an error for a missing folder", got)
	}
}
