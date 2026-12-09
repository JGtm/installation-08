// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package jobpriority

import (
	"fmt"
	"syscall"
)

var processPriority = controller{setPriority: setPriority}

// Begin lowers the process priority until the returned function is called.
func Begin() func() { return processPriority.begin() }

func setPriority(lower bool) error {
	const belowNormal = 0x00004000
	const normal = 0x00000020
	class := uintptr(normal)
	if lower {
		class = belowNormal
	}
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	process, _, _ := kernel32.NewProc("GetCurrentProcess").Call()
	if ok, _, err := kernel32.NewProc("SetPriorityClass").Call(process, class); ok == 0 {
		return fmt.Errorf("SetPriorityClass: %w", err)
	}
	return nil
}
