// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"errors"

	"golang.org/x/sys/windows"
)

// DiskFull reports whether err is a write refused because the disk has no room left. The text of
// such an error is in the language of the user's Windows, so nothing matches on it.
func DiskFull(err error) bool {
	return errors.Is(err, windows.ERROR_DISK_FULL) || errors.Is(err, windows.ERROR_HANDLE_DISK_FULL)
}
