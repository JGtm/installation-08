// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package main

// markInstalledVersion: only the Windows installer registers an entry.
func markInstalledVersion(exe, version string) error { return nil }
