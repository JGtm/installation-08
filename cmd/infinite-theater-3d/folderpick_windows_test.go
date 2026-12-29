// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"syscall"
	"testing"
	"unsafe"
)

// comTestObject stands in for a COM object: its first word is its method table, and the stand-in call
// writes over it.
var comTestObject [32]uintptr

// comWriteAt makes a COM call from depth frames down a stack and says whether what the call wrote is in
// the caller's variable.
func comWriteAt(depth int, table *[1]uintptr) bool {
	if depth > 0 {
		var frame [16]byte
		frame[depth%16] = 1
		return comWriteAt(depth-1, table) && frame[depth%16] == 1
	}
	comTestObject[0] = uintptr(unsafe.Pointer(table))
	size := uint32(255)
	comCall(unsafe.Pointer(&comTestObject), 0, uintptr(unsafe.Pointer(&size)))
	return size != 255
}

// TestComCallKeepsItsPointers — what a COM call writes lands in the caller's variable however deep the
// stack stands. GetComputerNameA stands in: it writes the name's length through its second argument.
func TestComCallKeepsItsPointers(t *testing.T) {
	table := &[1]uintptr{syscall.NewLazyDLL("kernel32.dll").NewProc("GetComputerNameA").Addr()}
	missed := 0
	for depth := 0; depth < 400; depth++ {
		landed := make(chan bool)
		go func() { landed <- comWriteAt(depth, table) }()
		if !<-landed {
			missed++
		}
	}
	if missed > 0 {
		t.Fatalf("%d of 400 calls wrote somewhere else", missed)
	}
}
