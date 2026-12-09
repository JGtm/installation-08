// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	mbIconWarning   = 0x30
	mbSetForeground = 0x10000
)

// startupMessageBox shows text in a warning box titled appDisplayName, in front, before any app
// window exists.
func startupMessageBox(text string) {
	_, _, _ = procMessageBoxW.Call(0, uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(text))),
		uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(appDisplayName))), mbOK|mbIconWarning|mbSetForeground)
}
