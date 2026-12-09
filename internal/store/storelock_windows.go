// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package store

import (
	"errors"
	"os"

	"golang.org/x/sys/windows"
)

// lockOffsetHigh places the locked byte far past the holder text, so other processes can still
// read the file to learn who holds it (LockFileEx locks block reads of the locked range only).
const lockOffsetHigh = 0x7FFFFFFF

// lockExclusive takes an exclusive LockFileEx lock on f without waiting; errLockHeld when another
// handle (in any process, or another handle in this one) holds it. Windows releases it when the
// handle closes, including when the process ends.
func lockExclusive(f *os.File) error {
	ov := windows.Overlapped{OffsetHigh: lockOffsetHigh}
	err := windows.LockFileEx(windows.Handle(f.Fd()),
		windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &ov)
	if errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
		return errLockHeld
	}
	return err
}

// lockShared takes a shared LockFileEx lock on the same byte without waiting: any number of
// copies hold it together, and it excludes an exclusive holder (an older build, or a copy
// checking that it is alone: Root.SoleHolder); errLockHeld when an exclusive holder has it.
func lockShared(f *os.File) error {
	ov := windows.Overlapped{OffsetHigh: lockOffsetHigh}
	err := windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &ov)
	if errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
		return errLockHeld
	}
	return err
}

// unlockExclusive releases the lock lockExclusive or lockShared took.
func unlockExclusive(f *os.File) error {
	ov := windows.Overlapped{OffsetHigh: lockOffsetHigh}
	return windows.UnlockFileEx(windows.Handle(f.Fd()), 0, 1, 0, &ov)
}
