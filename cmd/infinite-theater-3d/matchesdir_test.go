// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"path/filepath"
	"slices"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/store"
)

// storedMatchesDir is the match store of the data folder data: IT3D_MATCHES_DIR when set,
// else data\matches (store.ResolveMatchesDir, the app's own resolution).
func storedMatchesDir(t *testing.T, data string) string {
	t.Helper()
	dir, err := store.ResolveMatchesDir("", data)
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

// TestOpenStoreMatchesDir — openStore places the match store from --matches, then
// IT3D_MATCHES_DIR, else the data directory's matches folder; and a decode child is handed
// the same store explicitly.
func TestOpenStoreMatchesDir(t *testing.T) {
	data := t.TempDir()
	t.Setenv(store.MatchesDirEnv, "")
	root, err := openStore(data, "")
	if err != nil || root.MatchesDir() != filepath.Join(data, "matches") {
		t.Fatalf("default: %v, %v", root, err)
	}

	env := filepath.Join(t.TempDir(), "env-matches")
	t.Setenv(store.MatchesDirEnv, env)
	if root, err = openStore(data, ""); err != nil || root.MatchesDir() != env {
		t.Fatalf("env: %v, %v", root, err)
	}

	flagged := filepath.Join(t.TempDir(), "flag-matches")
	if root, err = openStore(data, flagged); err != nil || root.MatchesDir() != flagged {
		t.Fatalf("flag: %v, %v", root, err)
	}
	want := []string{"build-replay", "abc", "--recode", "--data", data, "--matches", flagged}
	if got := buildReplayArgs(root, "abc", true); !slices.Equal(got, want) {
		t.Fatalf("buildReplayArgs = %q, want %q", got, want)
	}
}
