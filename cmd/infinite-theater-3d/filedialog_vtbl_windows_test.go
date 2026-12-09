// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package main

import "testing"

// TestFileDialogVtblSlots pins every IFileDialog and IShellItem slot the dialogs call to its
// place in the Windows SDK's method order (shobjidl_core.h). A wrong slot calls a different
// method: SetDefaultExtension at 23 called Close, so the save dialog never opened.
func TestFileDialogVtblSlots(t *testing.T) {
	fileDialog := []string{
		"QueryInterface", "AddRef", "Release", // IUnknown
		"Show",                                                 // IModalWindow
		"SetFileTypes", "SetFileTypeIndex", "GetFileTypeIndex", // IFileDialog from here
		"Advise", "Unadvise", "SetOptions", "GetOptions", "SetDefaultFolder", "SetFolder",
		"GetFolder", "GetCurrentSelection", "SetFileName", "GetFileName", "SetTitle",
		"SetOkButtonLabel", "SetFileNameLabel", "GetResult", "AddPlace", "SetDefaultExtension",
		"Close", "SetClientGuid", "ClearClientData", "SetFilter",
	}
	shellItem := []string{"QueryInterface", "AddRef", "Release", "BindToHandler", "GetParent", "GetDisplayName"}
	slot := func(order []string, name string) int {
		for i, n := range order {
			if n == name {
				return i
			}
		}
		t.Fatalf("no method %s", name)
		return -1
	}
	for _, c := range []struct {
		name string
		got  int
	}{
		{"Release", vtblRelease}, {"Show", vtblShow}, {"SetFileTypes", vtblSetFileTypes},
		{"SetOptions", vtblSetOptions}, {"GetOptions", vtblGetOptions}, {"SetFolder", vtblSetFolder},
		{"SetFileName", vtblSetFileName}, {"SetTitle", vtblSetTitle}, {"GetResult", vtblGetResult},
		{"SetDefaultExtension", vtblSetDefaultExtension},
	} {
		if want := slot(fileDialog, c.name); c.got != want {
			t.Errorf("IFileDialog.%s: slot %d, want %d", c.name, c.got, want)
		}
	}
	if want := slot(shellItem, "GetDisplayName"); vtblItemGetDisplay != want {
		t.Errorf("IShellItem.GetDisplayName: slot %d, want %d", vtblItemGetDisplay, want)
	}
}
