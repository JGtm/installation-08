// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package texcompress

// volumeFree is not read here: ok is false, and the free-space floor does not apply.
var volumeFree = func(string) (free uint64, ok bool) { return 0, false }
