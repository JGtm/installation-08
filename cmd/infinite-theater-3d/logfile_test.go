// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestServerLogKeepsEarlierRuns — each launch keeps the earlier runs' logs, newest as .1, up to
// serverLogKeep of them; the oldest falls off.
func TestServerLogKeepsEarlierRuns(t *testing.T) {
	data := t.TempDir()
	for run := 1; run <= serverLogKeep+3; run++ {
		f, err := openServerLog(data)
		if err != nil {
			t.Fatal(err)
		}
		fmt.Fprintf(f, "run %d\n", run)
		_ = f.Close()
	}
	cur := filepath.Join(data, "logs", serverLogName)
	last := serverLogKeep + 3
	for i := 0; i <= serverLogKeep; i++ {
		p := cur
		if i > 0 {
			p = fmt.Sprintf("%s.%d", cur, i)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatalf("%s: %v", filepath.Base(p), err)
		}
		if want := fmt.Sprintf("run %d\n", last-i); string(b) != want {
			t.Fatalf("%s holds %q, want %q", filepath.Base(p), b, want)
		}
	}
	if _, err := os.Stat(fmt.Sprintf("%s.%d", cur, serverLogKeep+1)); err == nil {
		t.Fatal("a log older than serverLogKeep runs was kept")
	}
}

// TestServerLogKeepByteCap — the kept logs stay under the byte cap, oldest dropped first; the
// run just before is always kept.
func TestServerLogKeepByteCap(t *testing.T) {
	dir := t.TempDir()
	cur := filepath.Join(dir, serverLogName)
	for run := 1; run <= 5; run++ {
		rotateServerLogs(cur, 10, 250)
		if err := os.WriteFile(cur, []byte(strings.Repeat("x", 100)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	rotateServerLogs(cur, 10, 250)
	for i, want := range []bool{true, true, false, false, false} {
		_, err := os.Stat(fmt.Sprintf("%s.%d", cur, i+1))
		if (err == nil) != want {
			t.Fatalf("server.log.%d kept = %v, want %v", i+1, err == nil, want)
		}
	}
}

// TestDataFlagFromArgs — main opens the server log under the data root the command line names,
// before the command parses its flags.
func TestDataFlagFromArgs(t *testing.T) {
	cases := []struct {
		args []string
		want string
	}{
		{nil, ""},
		{[]string{"serve", "--addr", "x", "--data", `C:\s\d`}, `C:\s\d`},
		{[]string{"serve", "-data=D"}, "D"},
		{[]string{"serve", "--database", "x"}, ""},
		{[]string{"serve", "--", "--data", "x"}, ""},
		{[]string{"serve", "--data"}, ""},
	}
	for _, c := range cases {
		if got := dataFlagFromArgs(c.args); got != c.want {
			t.Errorf("dataFlagFromArgs(%q) = %q, want %q", c.args, got, c.want)
		}
	}
}
