// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package main

// startupMessageBox: outside Windows the process has a console; the message is in the log and
// the returned error.
func startupMessageBox(string) {}
