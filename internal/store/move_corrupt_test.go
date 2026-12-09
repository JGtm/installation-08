// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"bytes"
	"os"
	"testing"
)

// corruptCopies makes every file copy of a move land with the right size and wrong bytes.
func corruptCopies(t *testing.T) {
	t.Helper()
	orig := moveCopyFile
	moveCopyFile = func(src, dst string) (int64, error) {
		n, err := orig(src, dst)
		if err != nil {
			return n, err
		}
		return n, os.WriteFile(dst, bytes.Repeat([]byte{0}, int(n)), 0o644)
	}
	t.Cleanup(func() { moveCopyFile = orig })
}
