// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

// rename_retry.go — the last step of every atomic write under the store (WriteFileAtomic,
// WriteCopyAtomic, WriteStream): the rename of the finished temp file over the destination. On
// Windows that rename fails with a sharing violation or access denied while another handle has
// the destination open without FILE_SHARE_DELETE (another copy of the app sharing the match store
// reading the same file at that instant, an antivirus scan). It is retried a few times over at
// most about a second; any other error, or the last attempt's, is returned as is.

import (
	"errors"
	"os"
	"time"
)

// renameRetryWaits are the pauses before each retry (about 0.95 s in all).
var renameRetryWaits = []time.Duration{
	25 * time.Millisecond, 50 * time.Millisecond, 100 * time.Millisecond,
	200 * time.Millisecond, 250 * time.Millisecond, 325 * time.Millisecond,
}

// renameFn is os.Rename; a variable so a test makes it fail.
var renameFn = os.Rename

// renameRetry renames from over to, retrying while the destination is held (renameBusy).
func renameRetry(from, to string) error {
	err := renameFn(from, to)
	for _, wait := range renameRetryWaits {
		if err == nil || !renameBusy(err) {
			return err
		}
		time.Sleep(wait)
		err = renameFn(from, to)
	}
	return err
}

// renameBusy reports a rename refused because another handle holds the file (a sharing
// violation or access denied on Windows; renameBusyPlatform).
func renameBusy(err error) bool {
	var le *os.LinkError
	if errors.As(err, &le) {
		err = le.Err
	}
	return renameBusyPlatform(err)
}
