// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package main

import (
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestBuildChildPriorityFlags(t *testing.T) {
	const existing = 0x00000200
	cmd := &exec.Cmd{SysProcAttr: &syscall.SysProcAttr{CreationFlags: existing}}
	lowerChildPriority(cmd)
	want := uint32(existing | windows.CREATE_NO_WINDOW | 0x00004000)
	if cmd.SysProcAttr.CreationFlags != want || !cmd.SysProcAttr.HideWindow {
		t.Fatalf("child attributes = %+v, want flags %#x and hidden window", cmd.SysProcAttr, want)
	}
}

// startFakeChild starts the test binary as a decode child in a job of its own.
func startFakeChild(t *testing.T, mode string, limit time.Duration) (*exec.Cmd, windows.Handle) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	job, err := newDecodeJob(limit)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "build-replay")
	cmd.Env = append(os.Environ(), decodeChildEnv+"=1", fakeDecodeEnv+"="+mode)
	lowerChildPriority(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill() })
	if err := assignToJob(job, uint32(cmd.Process.Pid)); err != nil {
		t.Fatal(err)
	}
	return cmd, job
}

// waitChild waits for the child's end, and fails the test when it does not come.
func waitChild(t *testing.T, cmd *exec.Cmd) int {
	t.Helper()
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	select {
	case <-done:
		return cmd.ProcessState.ExitCode()
	case <-time.After(40 * time.Second):
		t.Fatal("the child is still running")
		return 0
	}
}

// TestDecodeChildStopsAtItsTimeLimit — a decoder that loops for ever is ended by Windows, and the
// reason is named.
func TestDecodeChildStopsAtItsTimeLimit(t *testing.T) {
	cmd, job := startFakeChild(t, "spin", time.Second)
	defer windows.CloseHandle(job)
	code := waitChild(t, cmd)
	if code != outOfTimeExit {
		t.Fatalf("exit code %d, want %d", code, outOfTimeExit)
	}
	if err := (&childOutput{}).failure(code); err.Error() != "the film decoder took too long and was stopped" {
		t.Fatalf("reason: %v", err)
	}
}

// TestDecodeChildEndsWithTheApp — closing the job's last handle, which Windows does when the app
// ends, ends the child.
func TestDecodeChildEndsWithTheApp(t *testing.T) {
	cmd, job := startFakeChild(t, "wait", time.Hour)
	windows.CloseHandle(job)
	waitChild(t, cmd)
}
