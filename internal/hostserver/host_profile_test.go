// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

import (
	"os"
	"testing"
)

// The host's process reads no profiling switch: a set variable writes nothing.
func TestHostWritesNoBuildProfile(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(cpuProfileEnv, dir)
	profileJob("moda")()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Errorf("a build wrote a profile: %s", entries[0].Name())
	}
}
