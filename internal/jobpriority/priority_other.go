// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package jobpriority

// Begin is a no-op on platforms without Windows priority classes.
func Begin() func() { return func() {} }

// WholeMachine is a no-op where Begin is one.
func WholeMachine(bool) {}

// Waited is a no-op where Begin is one.
func Waited(bool) {}
