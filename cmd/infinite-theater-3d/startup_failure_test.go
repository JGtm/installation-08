// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenedByHand(t *testing.T) {
	for _, c := range []struct {
		args string
		want bool
	}{
		{"", true},
		{"--match abc", true},
		{"--restart", true},
		{"--priority below --match abc", false},
		{"--priority=below", false},
		{"serve --open", false},
		{"decode --chunks x", false},
	} {
		if got := openedByHand(strings.Fields(c.args)); got != c.want {
			t.Errorf("%q: %v, want %v", c.args, got, c.want)
		}
	}
}

// TestStartupFailureText: a cause the user can act on is in plain words with its folder, any
// other keeps its own text, and the log is named only when there is one.
func TestStartupFailureText(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "in-the-way")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := claimDataDir(file) // a file where the folder should be
	if !errors.Is(err, errDataDirUnusable) {
		t.Fatalf("claim on a file: %v", err)
	}
	text := startupFailureText(err, file)
	if !strings.Contains(text, "cannot be written") || !strings.Contains(text, file) || strings.Contains(text, "Log:") {
		t.Errorf("unusable folder: %q", text)
	}
	if text := startupFailureText(fmt.Errorf("%w (x)", errDataDirBusy), dir); !strings.Contains(text, "Another copy is open") {
		t.Errorf("busy: %q", text)
	}
	log := filepath.Join(dir, logsDirName(), serverLogName)
	if err := os.MkdirAll(filepath.Dir(log), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(log, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if text := startupFailureText(errors.New("no free port"), dir); !strings.Contains(text, "no free port") || !strings.Contains(text, log) {
		t.Errorf("other: %q", text)
	}
}

// TestGameProblem: a missing game and one Steam is still downloading each say so.
func TestGameProblem(t *testing.T) {
	lib := t.TempDir()
	deploy := filepath.Join(lib, "steamapps", "common", "game", "deploy")
	if got := gameProblem(deploy); !strings.Contains(got, "not found") {
		t.Errorf("missing: %q", got)
	}
	if err := os.MkdirAll(deploy, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := gameProblem(deploy); got != "" {
		t.Errorf("installed: %q", got)
	}
	if err := os.WriteFile(filepath.Join(lib, "steamapps", "appmanifest_1240440.acf"), []byte("\t\"StateFlags\"\t\t\"1026\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := gameProblem(deploy); !strings.Contains(got, "still downloading") {
		t.Errorf("downloading: %q", got)
	}
}
