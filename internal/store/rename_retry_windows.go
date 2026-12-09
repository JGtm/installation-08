// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package store

import (
	"errors"

	"golang.org/x/sys/windows"
)

// renameBusyPlatform: ERROR_SHARING_VIOLATION or ERROR_ACCESS_DENIED (what MoveFileEx answers
// while another handle has the destination open).
func renameBusyPlatform(err error) bool {
	return errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_ACCESS_DENIED)
}
