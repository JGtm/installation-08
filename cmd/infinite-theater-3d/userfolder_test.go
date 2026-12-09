// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"os"
	"path/filepath"
	"testing"
)

// TestDocumentsAppFolder — an existing Documents\Installation 08 keeps being used; without
// it the folder is Documents\Hindsight. The helper creates nothing.
func TestDocumentsAppFolder(t *testing.T) {
	t.Run("neither exists: new name", func(t *testing.T) {
		home := t.TempDir()
		want := filepath.Join(home, "Documents", "Hindsight")
		if got := documentsAppFolder(home); got != want {
			t.Errorf("documentsAppFolder = %q, want %q", got, want)
		}
		if _, err := os.Stat(filepath.Join(home, "Documents")); !os.IsNotExist(err) {
			t.Errorf("the helper created a folder (stat err %v)", err)
		}
	})
	t.Run("old exists: old name", func(t *testing.T) {
		home := t.TempDir()
		old := filepath.Join(home, "Documents", "Installation 08")
		if err := os.MkdirAll(old, 0o755); err != nil {
			t.Fatal(err)
		}
		if got := documentsAppFolder(home); got != old {
			t.Errorf("documentsAppFolder = %q, want the old folder %q", got, old)
		}
	})
	t.Run("both exist: old name", func(t *testing.T) {
		home := t.TempDir()
		old := filepath.Join(home, "Documents", "Installation 08")
		for _, d := range []string{old, filepath.Join(home, "Documents", "Hindsight")} {
			if err := os.MkdirAll(d, 0o755); err != nil {
				t.Fatal(err)
			}
		}
		if got := documentsAppFolder(home); got != old {
			t.Errorf("documentsAppFolder = %q, want the old folder %q", got, old)
		}
	})
}
