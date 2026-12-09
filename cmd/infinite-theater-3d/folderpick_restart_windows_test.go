// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"os/exec"
	"testing"

	"golang.org/x/sys/windows"
)

// TestRestartChildShowsItsWindow — the app's restarted copy is started without a console and
// without a hidden show state: HideWindow (STARTF_USESHOWWINDOW, SW_HIDE) hid the new copy's app
// window for good, since Windows applies it to the child's first ShowWindow.
func TestRestartChildShowsItsWindow(t *testing.T) {
	cmd := exec.Command("hindsight.exe", "--restart")
	restartChildAttr(cmd)
	a := cmd.SysProcAttr
	if a == nil {
		t.Fatal("no SysProcAttr")
	}
	if a.HideWindow {
		t.Fatal("HideWindow set: the new copy's window would start hidden")
	}
	if a.CreationFlags&windows.CREATE_NO_WINDOW == 0 {
		t.Fatal("CREATE_NO_WINDOW missing: a console build would get a visible console")
	}
}
