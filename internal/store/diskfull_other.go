// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package store

import (
	"errors"
	"syscall"
)

// DiskFull reports whether err is a write refused because the disk has no room left.
func DiskFull(err error) bool { return errors.Is(err, syscall.ENOSPC) }
