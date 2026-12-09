// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestResolveMatchesDir — the match store resolution: --matches wins, then IT3D_MATCHES_DIR,
// then the unchanged default <data>\matches. A configured folder that is absent is created
// when its parent exists.
func TestResolveMatchesDir(t *testing.T) {
	data := t.TempDir()
	elsewhere := t.TempDir()
	fromFlag := filepath.Join(elsewhere, "flag-store")
	fromEnv := filepath.Join(elsewhere, "env-store")

	t.Setenv(MatchesDirEnv, "")
	if got, err := ResolveMatchesDir("", data); err != nil || got != filepath.Join(data, "matches") {
		t.Fatalf("default: %q, %v", got, err)
	}

	t.Setenv(MatchesDirEnv, fromEnv)
	if got, err := ResolveMatchesDir("", data); err != nil || got != fromEnv {
		t.Fatalf("env: %q, %v", got, err)
	}
	if info, err := os.Stat(fromEnv); err != nil || !info.IsDir() {
		t.Fatalf("env folder not created: %v", err)
	}

	if got, err := ResolveMatchesDir(fromFlag, data); err != nil || got != fromFlag {
		t.Fatalf("flag over env: %q, %v", got, err)
	}
	if info, err := os.Stat(fromFlag); err != nil || !info.IsDir() {
		t.Fatalf("flag folder not created: %v", err)
	}
}

// TestResolveMatchesDirMissingParent — a configured store whose parent is missing (an
// unplugged drive) is an error naming the path and the variable, never the default.
func TestResolveMatchesDirMissingParent(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "no-such-drive", "matches")
	t.Setenv(MatchesDirEnv, missing)
	got, err := ResolveMatchesDir("", t.TempDir())
	if err == nil {
		t.Fatalf("missing parent resolved to %q", got)
	}
	if !strings.Contains(err.Error(), missing) || !strings.Contains(err.Error(), MatchesDirEnv) {
		t.Fatalf("error does not name the path and the variable: %v", err)
	}
	if _, statErr := os.Stat(filepath.Dir(missing)); !os.IsNotExist(statErr) {
		t.Fatalf("parent was created: %v", statErr)
	}

	_, err = ResolveMatchesDir(missing, t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "--matches") {
		t.Fatalf("flag error does not name --matches: %v", err)
	}

	file := filepath.Join(t.TempDir(), "a-file")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ResolveMatchesDir(file, t.TempDir()); err == nil {
		t.Fatal("a file resolved as the match store")
	}
}

// TestOpenMatchesElsewhere — a store opened with the match store elsewhere keeps every match
// path there and creates no matches folder in the data directory.
func TestOpenMatchesElsewhere(t *testing.T) {
	data := t.TempDir()
	matches := filepath.Join(t.TempDir(), "matches")
	root, err := Open(data, matches)
	if err != nil {
		t.Fatal(err)
	}
	if root.MatchesDir() != matches {
		t.Fatalf("MatchesDir = %q, want %q", root.MatchesDir(), matches)
	}
	p, err := root.MatchReplayPath("abc")
	if err != nil || p != filepath.Join(matches, "abc", "replay.json.gz") {
		t.Fatalf("MatchReplayPath = %q, %v", p, err)
	}
	if _, err := os.Stat(filepath.Join(data, "matches")); !os.IsNotExist(err) {
		t.Fatalf("data\\matches created: %v", err)
	}
	if _, err := os.Stat(filepath.Join(data, "maps")); err != nil {
		t.Fatalf("data\\maps not created: %v", err)
	}
}
