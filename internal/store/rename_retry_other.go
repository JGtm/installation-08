// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package store

// renameBusyPlatform: a POSIX rename replaces an open file, so nothing is retried.
func renameBusyPlatform(error) bool { return false }
