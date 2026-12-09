// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package main

import (
	"os/exec"
	"syscall"
	"testing"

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
