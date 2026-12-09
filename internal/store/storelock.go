// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

// storelock.go — the match store's own lock. Two installs (two data folders) can name the same
// match store (IT3D_MATCHES_DIR, --matches, the saved folder on an external drive, or a second
// build variant beside the default one). The server takes a SHARED OS lock on <store>\.store.lock
// when it opens the store and holds it for the life of the process (the operating system lets go
// when the process ends, even when it is killed): current copies hold it together and all write.
// Moving or switching the store needs the copy to be alone (SoleHolder). The holder writes who it
// is into the file (the last one to open wins). A copy that finds the lock held EXCLUSIVELY (a
// build from before the shared lock) still lists and plays the matches, but its store is read-only: every
// write under the match store (Root.WriteFile/WriteCopy/WriteStream, SaveMatchMeta, the match
// index) is refused with a StoreLockedError naming the other install.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

// StoreLockName is the lock file a server holds in its match store.
const StoreLockName = ".store.lock"

// ErrStoreLocked is a write into a match store another copy of Hindsight holds.
var ErrStoreLocked = errors.New("match store in use by another copy of Hindsight")

// errLockHeld is the platform lock's answer when another handle holds the lock.
var errLockHeld = errors.New("store lock held")

// StoreHolder is who holds a match store's lock, as the holder recorded it.
type StoreHolder struct {
	PID     int       `json:"pid"`
	Exe     string    `json:"exe,omitempty"`
	DataDir string    `json:"dataDir,omitempty"`
	Since   time.Time `json:"since"`
}

// Reason is the sentence a refused write shows.
func (h StoreHolder) Reason() string {
	var detail string
	switch {
	case h.DataDir != "" && !h.Since.IsZero():
		detail = fmt.Sprintf(" (data folder %s, since %s)", h.DataDir, h.Since.Local().Format("Jan 2 3:04 PM"))
	case h.DataDir != "":
		detail = fmt.Sprintf(" (data folder %s)", h.DataDir)
	}
	return "The match folder is in use by another copy of Hindsight" + detail + "."
}

// StoreLockedError is a write refused because another install holds the store.
type StoreLockedError struct{ Holder StoreHolder }

func (e *StoreLockedError) Error() string { return e.Holder.Reason() }

// Is makes errors.Is(err, ErrStoreLocked) true.
func (e *StoreLockedError) Is(target error) bool { return target == ErrStoreLocked }

// storeLockState is Root's hold on its store lock, or who else holds it.
type storeLockState struct {
	mu   sync.Mutex
	file *os.File // non-nil while this process holds the lock
	// lockedBy is set while another process holds the lock; this copy's store is read-only.
	lockedBy atomic.Pointer[StoreHolder]
	// lastTry is when a read-only copy last tried to take the lock (UnixNano).
	lastTry atomic.Int64
	// wanted: LockStore was called (the server), so Available takes the lock when an unavailable
	// store's folder comes back. A Root nobody locked (the CLI, tests) never takes it on its own.
	wanted atomic.Bool
}

// lockRetryEvery is how often a read-only copy tries again to take a lock the other copy let go.
const lockRetryEvery = 2 * time.Second

// lockPath is the store's lock file.
func (r *Root) lockPath() string { return filepath.Join(r.matches, StoreLockName) }

// LockStore takes the match store's lock, retrying for up to wait while another process holds
// it (the app's own restart waits for the copy it replaces). It answers nil when this process
// holds it (or the store folder is not there: Available takes it once the folder is back), and
// the holder when another process still holds it after wait: the store is read-only from then
// on (LockedBy). Any other failure is returned and leaves the store writable.
func (r *Root) LockStore(wait time.Duration) (*StoreHolder, error) {
	r.lock.wanted.Store(true)
	deadline := time.Now().Add(wait)
	for {
		holder, err := r.tryLockStore()
		if err != nil || holder == nil || !time.Now().Before(deadline) {
			return holder, err
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// tryLockStore is one attempt of LockStore.
func (r *Root) tryLockStore() (*StoreHolder, error) {
	s := &r.lock
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastTry.Store(time.Now().UnixNano())
	if s.file != nil {
		return nil, nil
	}
	if info, err := os.Stat(r.matches); err != nil || !info.IsDir() {
		return nil, nil // never create the store just to lock it
	}
	f, err := os.OpenFile(r.lockPath(), os.O_RDWR|os.O_CREATE, 0o644) //nolint:gosec // store path
	if err != nil {
		return nil, fmt.Errorf("open the match store lock: %w", err)
	}
	// Shared: every current copy (a second build variant beside the default one) holds it together
	// and writes into the store, whose writes are cross-process safe (temp file and rename,
	// store.go WriteFile/WriteCopy/WriteStream; the index's own lock and merge, index.go
	// commitIndex). An older build that takes it exclusively still turns a later copy read-only,
	// and is itself refused while a current copy holds it. Moving or switching the store needs
	// the copy to be alone (SoleHolder).
	if err := lockShared(f); err != nil {
		_ = f.Close()
		if !errors.Is(err, errLockHeld) {
			return nil, fmt.Errorf("lock the match store: %w", err)
		}
		h := ReadStoreHolder(r.matches)
		s.lockedBy.Store(&h)
		return &h, nil
	}
	exe, _ := os.Executable()
	me := StoreHolder{PID: os.Getpid(), Exe: exe, DataDir: r.dir, Since: time.Now()}
	if raw, err := json.Marshal(me); err == nil {
		// The lock covers a byte far past the text (lockExclusive), so others can read who holds it.
		_ = f.Truncate(0)
		_, _ = f.WriteAt(append(raw, '\n'), 0)
		_ = f.Sync()
	}
	s.file = f
	s.lockedBy.Store(nil)
	return nil, nil
}

// ReadStoreHolder reads who holds the store lock in matchesDir (zero fields when unreadable).
func ReadStoreHolder(matchesDir string) StoreHolder {
	var h StoreHolder
	if raw, err := os.ReadFile(filepath.Join(matchesDir, StoreLockName)); err == nil { //nolint:gosec // store path
		_ = json.Unmarshal(raw, &h)
	}
	return h
}

// LockedBy is the other install holding the match store, nil when this copy may write. A
// read-only copy tries again to take the lock at most every lockRetryEvery, so it becomes
// writable once the other copy closes.
func (r *Root) LockedBy() *StoreHolder {
	s := &r.lock
	by := s.lockedBy.Load()
	if by == nil {
		return nil
	}
	if time.Since(time.Unix(0, s.lastTry.Load())) < lockRetryEvery {
		return by
	}
	if h, err := r.tryLockStore(); err == nil && h == nil {
		return nil
	}
	return s.lockedBy.Load()
}

// ErrStoreShared is a move or switch of the match store refused while another copy of Hindsight
// has it open too.
var ErrStoreShared = errors.New("the match folder is open in another copy of Hindsight too; close it first")

// SoleHolder reports whether this process is the only copy holding the match store (true also
// when it holds no lock: a CLI Root, or a store folder that is not there). It briefly trades its
// shared lock for an exclusive one, which any other holder's lock refuses, and takes the shared
// one back.
func (r *Root) SoleHolder() bool {
	s := &r.lock
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.file == nil {
		return s.lockedBy.Load() == nil
	}
	_ = unlockExclusive(s.file)
	alone := lockExclusive(s.file) == nil
	if alone {
		_ = unlockExclusive(s.file)
	}
	if err := lockShared(s.file); err != nil {
		// An older build took it exclusively in between: read-only from now on.
		_ = s.file.Close()
		s.file = nil
		h := ReadStoreHolder(r.matches)
		s.lockedBy.Store(&h)
		return false
	}
	return alone
}

// ReleaseStore lets go of the store lock (the file stays: removing it would race a copy
// waiting to open it).
func (r *Root) ReleaseStore() {
	s := &r.lock
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.file != nil {
		_ = unlockExclusive(s.file)
		_ = s.file.Close()
		s.file = nil
	}
}
