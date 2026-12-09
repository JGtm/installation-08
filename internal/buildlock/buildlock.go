// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package buildlock is a cross-process lock per build key: an OS file lock on
// <dir>\<key>.lock, so two copies of the app sharing one data folder (two build variants) never
// build the same map, weapon library, first-person library, spartan pieces, variant layer or
// match document at once. The operating system lets go when the process ends, even when it is
// killed, so a crashed builder never leaves the key locked. The lock file stays (removing it
// would race a copy about to open it).
package buildlock

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// errHeld is the platform lock's answer when another handle holds the lock.
var errHeld = errors.New("build lock held")

// pollEvery is how often a waiting copy tries the lock again.
var pollEvery = 100 * time.Millisecond

// FileName is the lock file for key: every character outside letters, digits, dot, dash and
// underscore becomes an underscore.
func FileName(key string) string {
	var b strings.Builder
	for _, r := range key {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '.', r == '-', r == '_':
			b.WriteRune(r)
		default:
			b.WriteByte('_')
		}
	}
	return b.String() + ".lock"
}

// Acquire takes the lock for key in dir, waiting while another process (or another handle in
// this one) holds it, until ctx ends. waited reports whether it had to wait: the holder may have
// built the output meanwhile, so the caller checks it again before building.
func Acquire(ctx context.Context, dir, key string) (release func(), waited bool, err error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, false, fmt.Errorf("build lock folder: %w", err)
	}
	path := filepath.Join(dir, FileName(key))
	for {
		f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o644) //nolint:gosec // data path
		if err != nil {
			return nil, waited, fmt.Errorf("open build lock: %w", err)
		}
		lerr := lockExclusive(f)
		if lerr == nil {
			return func() { _ = unlock(f); _ = f.Close() }, waited, nil
		}
		_ = f.Close()
		if !errors.Is(lerr, errHeld) {
			return nil, waited, fmt.Errorf("take build lock %s: %w", key, lerr)
		}
		waited = true
		select {
		case <-ctx.Done():
			return nil, waited, ctx.Err()
		case <-time.After(pollEvery):
		}
	}
}
