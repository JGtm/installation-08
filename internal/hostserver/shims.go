// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package hostserver

// shims.go - the names the generated server calls in the files tools/genhostserver leaves out
// (the app window, the startup message box). A host has neither.

import "errors"

// openWindow: a host opens no window of the app's own.
var openWindow = func(string) error { return errors.New("a host has no app window") }

// A host reads no developer switch from its process environment: no build profile is written.
func init() { cpuProfileGetenv = func(string) string { return "" } }

// startupMessageBox: a host shows no message box; the build guard's text is in the log.
func startupMessageBox(string) {}
