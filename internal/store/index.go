// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

// index.go — the match index: one file in the match store (index.json) with a summary row per
// match folder, so a listing reads one file instead of every match's match.json and
// stats-full.json (on a hard drive with thousands of matches, the difference between an instant
// home screen and minutes of seeking).
//
// The folders stay the truth; the index is a cache of them. Every listing takes one directory
// listing of the match store (no per-match file reads) and compares it with the rows: a folder
// with no row, or whose modification time in the listing differs from its row's, is read again;
// a row whose folder is gone is dropped. A missing, unreadable or older-version index is the same
// case with every folder to read. A small repair runs inside the listing; a large one (a store
// moved or copied by hand, a first start after an upgrade) runs in the background and reports
// done of total (ListMatchesNow, IndexProgress).
//
// Writes are atomic (a temp file, then rename) and serialized across processes by a lock file
// (index.lock), and each writer merges what another process wrote since it last read the file:
// the server and a decode child (which writes match.json through SaveMatchMeta) both keep it
// current. A crash mid-write loses at most the newest rows, which the next listing reads back
// from their folders.

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// IndexFileName is the match index in the match store.
	IndexFileName = "index.json"
	// indexVersion is the index format; a file of another version is rebuilt from the folders.
	indexVersion = 1
	// indexInlineRepair is the most folders a listing reads itself; ListMatchesNow hands a larger
	// repair to the background and reports its progress instead.
	indexInlineRepair = 64
	indexLockName     = "index.lock"
	// indexLockStale: a lock file older than this is from a process that died holding it.
	indexLockStale = 30 * time.Second
	// indexLockWait is how long a writer waits for the lock before leaving the write to the next
	// listing (the rows it would have written are read back from their folders then).
	indexLockWait = 5 * time.Second
)

// IndexRow is one match folder in the index.
type IndexRow struct {
	// Dir is the folder name (the match id).
	Dir string `json:"dir"`
	// Mod is the folder's modification time as the store listing reported it, Unix nanoseconds
	// (0 forces a read at the next listing).
	Mod int64 `json:"mod"`
	// Listed says the folder has a readable match.json (a folder still being fetched has none).
	Listed bool `json:"listed"`
	// Bytes is the folder's size when the row was read.
	Bytes int64 `json:"bytes"`
	// Match is the folder's match.json; MapAssetVersion is the map variant version from its
	// stats-full.json (Match leaves that field out of its own JSON).
	Match           Match  `json:"match"`
	MapAssetVersion string `json:"mapAssetVersion,omitempty"`
}

type indexDoc struct {
	Version int        `json:"version"`
	Rows    []IndexRow `json:"rows"`
}

// IndexProgress is a background index rebuild: rows read of rows to read.
type IndexProgress struct {
	Running bool `json:"running"`
	Done    int  `json:"done"`
	Total   int  `json:"total"`
}

// fileStamp identifies a version of index.json: its modification time and size.
type fileStamp struct {
	mod, size int64
}

type matchIndex struct {
	mu     sync.Mutex
	rows   map[string]IndexRow
	loaded bool
	stamp  fileStamp // index.json as last read or written by this process
	// repair admits one repair at a time; a listing that needs one while another runs waits
	// for it and then finds nothing left to read.
	repair  sync.Mutex
	running atomic.Bool
	done    atomic.Int64
	total   atomic.Int64
}

func newMatchIndex() *matchIndex { return &matchIndex{rows: map[string]IndexRow{}} }

// storeListing is one directory listing of the match store: each match folder's modification
// time, and index.json's stamp.
type storeListing struct {
	dirs     map[string]int64
	index    fileStamp
	hasIndex bool
	missing  bool // the match store folder itself does not exist
}

func (r *Root) indexPath() string { return filepath.Join(r.MatchesDir(), IndexFileName) }

// listStore lists the match store once. Only folders named like a match id count (a move's
// ".moving-<id>" folder and anything else are not matches).
func (r *Root) listStore() (storeListing, error) {
	l := storeListing{dirs: map[string]int64{}}
	entries, err := os.ReadDir(r.MatchesDir())
	if err != nil {
		if os.IsNotExist(err) {
			l.missing = true
			return l, nil
		}
		return l, fmt.Errorf("list matches: %w", err)
	}
	for _, e := range entries {
		switch {
		case e.IsDir() && MatchIDValid(e.Name()):
			info, err := e.Info()
			if err != nil {
				continue // gone between the listing and now
			}
			l.dirs[e.Name()] = info.ModTime().UnixNano()
		case !e.IsDir() && e.Name() == IndexFileName:
			if info, err := e.Info(); err == nil {
				l.index, l.hasIndex = fileStamp{info.ModTime().UnixNano(), info.Size()}, true
			}
		}
	}
	return l, nil
}

// readIndexFile reads index.json; ok is false when it is absent, unreadable or of another
// version (all of which mean: rebuild from the folders).
func readIndexFile(path string) (map[string]IndexRow, bool) {
	raw, err := os.ReadFile(path) //nolint:gosec // store path
	if err != nil {
		return nil, false
	}
	var doc indexDoc
	if json.Unmarshal(raw, &doc) != nil || doc.Version != indexVersion {
		return nil, false
	}
	rows := make(map[string]IndexRow, len(doc.Rows))
	for _, row := range doc.Rows {
		if MatchIDValid(row.Dir) {
			rows[row.Dir] = row
		}
	}
	return rows, true
}

func statStamp(path string) (fileStamp, bool) {
	info, err := os.Stat(path)
	if err != nil {
		return fileStamp{}, false
	}
	return fileStamp{info.ModTime().UnixNano(), info.Size()}, true
}

// plan brings the in-memory rows up to the file another process may have written, and names the
// folders to read and the rows to drop. Caller holds idx.mu.
func (r *Root) plan(l storeListing) (toRead []string, drop []string) {
	idx := r.idx
	if l.hasIndex && (!idx.loaded || l.index != idx.stamp) {
		if rows, ok := readIndexFile(r.indexPath()); ok {
			idx.rows = rows
		} else if !idx.loaded {
			idx.rows = map[string]IndexRow{}
		}
		idx.stamp, idx.loaded = l.index, true
	}
	idx.loaded = true
	for dir, mod := range l.dirs {
		if row, ok := idx.rows[dir]; !ok || row.Mod != mod {
			toRead = append(toRead, dir)
		}
	}
	for dir := range idx.rows {
		if _, ok := l.dirs[dir]; !ok {
			drop = append(drop, dir)
		}
	}
	sort.Strings(toRead)
	return toRead, drop
}

// readRow reads one match folder into its row; mod is the folder's time from the listing.
func (r *Root) readRow(dir string, mod int64) IndexRow {
	folder := filepath.Join(r.MatchesDir(), dir)
	row := IndexRow{Dir: dir, Mod: mod, Bytes: folderBytes(folder)}
	raw, err := os.ReadFile(filepath.Join(folder, "match.json")) //nolint:gosec // store path
	if err != nil {
		return row // no summary yet: not a listed match
	}
	var m Match
	if json.Unmarshal(raw, &m) != nil {
		return row // unreadable summary: not listed, the listing never fails over it
	}
	row.Listed, row.Match = true, m
	row.MapAssetVersion = matchMapVersion(folder, m.MapAssetID)
	return row
}

// folderBytes is the size of every file under dir (the listing's sizes: no file is opened).
func folderBytes(dir string) int64 {
	var n int64
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if info, err := d.Info(); err == nil && info.Mode().IsRegular() {
			n += info.Size()
		}
		return nil
	})
	return n
}

// commitIndex applies read rows and dropped folders to memory and to index.json. A write that
// cannot take the lock or fails is logged and left to the next listing. Caller holds idx.mu.
func (r *Root) commitIndex(put []IndexRow, drop []string) {
	idx := r.idx
	for _, dir := range drop {
		delete(idx.rows, dir)
	}
	for _, row := range put {
		idx.rows[row.Dir] = row
	}
	if _, err := os.Stat(r.MatchesDir()); err != nil {
		return // never create the match store just to write its index
	}
	if r.LockedBy() != nil {
		return // another install holds the store: the rows stay in memory, the file is theirs
	}
	err := r.withIndexLock(func() error {
		// Another process may have written rows since this one last read the file: keep theirs
		// for every folder this commit did not just read or drop.
		if st, ok := statStamp(r.indexPath()); ok && st != idx.stamp {
			if rows, ok := readIndexFile(r.indexPath()); ok {
				mine := make(map[string]bool, len(put)+len(drop))
				for _, row := range put {
					mine[row.Dir] = true
				}
				for _, dir := range drop {
					mine[dir] = true
				}
				for dir, row := range rows {
					if !mine[dir] {
						idx.rows[dir] = row
					}
				}
			}
		}
		doc := indexDoc{Version: indexVersion, Rows: make([]IndexRow, 0, len(idx.rows))}
		for _, row := range idx.rows {
			doc.Rows = append(doc.Rows, row)
		}
		sort.Slice(doc.Rows, func(i, j int) bool { return doc.Rows[i].Dir < doc.Rows[j].Dir })
		raw, err := json.Marshal(doc)
		if err != nil {
			return err
		}
		if err := WriteFileAtomic(r.indexPath(), append(raw, '\n')); err != nil {
			return err
		}
		if st, ok := statStamp(r.indexPath()); ok {
			idx.stamp = st
		}
		return nil
	})
	if err != nil {
		slog.Warn("match index not written; the next listing reads the changed folders again", "err", err)
	}
}

// withIndexLock runs f holding index.lock in the match store, the lock every process that writes
// the index takes.
func (r *Root) withIndexLock(f func() error) error {
	lock := filepath.Join(r.MatchesDir(), indexLockName)
	deadline := time.Now().Add(indexLockWait)
	for {
		fh, err := os.OpenFile(lock, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644) //nolint:gosec // store path
		if err == nil {
			_ = fh.Close()
			defer func() { _ = os.Remove(lock) }()
			return f()
		}
		if info, serr := os.Stat(lock); serr == nil && time.Since(info.ModTime()) > indexLockStale {
			_ = os.Remove(lock)
			continue
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("match index lock busy: %w", err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// indexMatches is the listed rows as matches, newest import first. Caller holds idx.mu.
func (r *Root) indexMatches() []Match {
	out := make([]Match, 0, len(r.idx.rows))
	for _, row := range r.idx.rows {
		if !row.Listed {
			continue
		}
		m := row.Match
		m.MapAssetVersion = row.MapAssetVersion
		out = append(out, m)
	}
	sortMatches(out)
	return out
}

// IndexRows is every row of the match index (listed or not), current as of one store listing;
// it repairs the index first when it needs it, like ListMatches.
func (r *Root) IndexRows() ([]IndexRow, error) {
	if _, err := r.ListMatches(); err != nil {
		return nil, err
	}
	r.idx.mu.Lock()
	defer r.idx.mu.Unlock()
	out := make([]IndexRow, 0, len(r.idx.rows))
	for _, row := range r.idx.rows {
		out = append(out, row)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Dir < out[j].Dir })
	return out, nil
}

// IndexSummary is the store's match count and total size from the index, without waiting: while
// a large repair runs in the background it answers only the repair's progress (Running).
func (r *Root) IndexSummary() (matches int, bytes int64, progress IndexProgress) {
	ms, progress, err := r.ListMatchesNow()
	if err != nil || (ms == nil && progress.Running) {
		return 0, 0, progress
	}
	r.idx.mu.Lock()
	defer r.idx.mu.Unlock()
	for _, row := range r.idx.rows {
		bytes += row.Bytes
	}
	return len(ms), bytes, progress
}

// IndexMods is each indexed match folder's modification time as of the last listing (Unix ns):
// a key that changes whenever anything is written into the folder (every store write is a temp
// file renamed into it), for caches derived from a match's files.
func (r *Root) IndexMods() map[string]int64 {
	r.idx.mu.Lock()
	defer r.idx.mu.Unlock()
	out := make(map[string]int64, len(r.idx.rows))
	for dir, row := range r.idx.rows {
		out[dir] = row.Mod
	}
	return out
}

// ListMatches returns every listed match, newest import first, from the match index (repairing
// it first when the store listing disagrees with it, however long that takes).
func (r *Root) ListMatches() ([]Match, error) {
	ms, _, err := r.listMatches(true)
	return ms, err
}

// ListMatchesNow is ListMatches for a caller that must not wait on a large repair (the home
// screen's list request): when one is needed it runs in the background and ListMatchesNow
// returns its progress with ok false; the caller asks again.
func (r *Root) ListMatchesNow() (ms []Match, progress IndexProgress, err error) {
	ms, progress, err = r.listMatches(false)
	return ms, progress, err
}

// IndexProgress reports the background index rebuild, if one is running.
func (r *Root) IndexProgress() IndexProgress {
	return IndexProgress{Running: r.idx.running.Load(), Done: int(r.idx.done.Load()), Total: int(r.idx.total.Load())}
}

func (r *Root) listMatches(wait bool) ([]Match, IndexProgress, error) {
	l, err := r.listStore()
	if err != nil {
		return nil, IndexProgress{}, err
	}
	idx := r.idx
	idx.mu.Lock()
	toRead, drop := r.plan(l)
	if len(toRead) == 0 {
		if len(drop) > 0 || (!l.hasIndex && !l.missing) {
			r.commitIndex(nil, drop)
		}
		ms := r.indexMatches()
		idx.mu.Unlock()
		return ms, IndexProgress{}, nil
	}
	idx.mu.Unlock()
	if len(toRead) > indexInlineRepair && !wait {
		if idx.running.CompareAndSwap(false, true) {
			idx.done.Store(0)
			idx.total.Store(int64(len(toRead)))
			go func() {
				defer idx.running.Store(false)
				r.repairIndex()
			}()
		}
		return nil, r.IndexProgress(), nil
	}
	r.repairIndex()
	idx.mu.Lock()
	defer idx.mu.Unlock()
	return r.indexMatches(), IndexProgress{}, nil
}

// repairIndex reads every folder the store listing disagrees with and commits the rows,
// counting done of total as it goes. One repair runs at a time; the second finds the first's
// work done.
func (r *Root) repairIndex() {
	idx := r.idx
	idx.repair.Lock()
	defer idx.repair.Unlock()
	l, err := r.listStore()
	if err != nil {
		slog.Warn("match index repair: list the store", "err", err)
		return
	}
	idx.mu.Lock()
	toRead, drop := r.plan(l)
	idx.mu.Unlock()
	idx.done.Store(0)
	idx.total.Store(int64(len(toRead)))
	rows := make([]IndexRow, 0, len(toRead))
	for _, dir := range toRead {
		rows = append(rows, r.readRow(dir, l.dirs[dir]))
		idx.done.Add(1)
		// Commit in batches, so a long rebuild stopped halfway keeps what it read.
		if len(rows) >= 500 {
			idx.mu.Lock()
			r.commitIndex(rows, drop)
			idx.mu.Unlock()
			rows, drop = rows[:0], nil
		}
	}
	idx.mu.Lock()
	r.commitIndex(rows, drop)
	idx.mu.Unlock()
	if len(toRead) > indexInlineRepair {
		slog.Info("match index rebuilt from the match folders", "folders", len(toRead), "dropped", len(drop))
	}
}

// indexPut refreshes one match's row after its match.json was written (SaveMatchMeta). The row's
// folder time is taken from the folder itself; when the store listing reports it differently,
// the next listing simply reads the folder once more.
func (r *Root) indexPut(id string) {
	folder := filepath.Join(r.MatchesDir(), id)
	info, err := os.Stat(folder)
	if err != nil {
		return
	}
	row := r.readRow(id, info.ModTime().UnixNano())
	idx := r.idx
	idx.mu.Lock()
	defer idx.mu.Unlock()
	if !idx.loaded {
		if rows, ok := readIndexFile(r.indexPath()); ok {
			idx.rows = rows
			if st, ok := statStamp(r.indexPath()); ok {
				idx.stamp = st
			}
		}
		idx.loaded = true
	}
	r.commitIndex([]IndexRow{row}, nil)
}

// sortMatches orders matches newest import first (ties by id, so the order is stable).
func sortMatches(out []Match) {
	sort.Slice(out, func(i, j int) bool {
		ti, e1 := time.Parse(time.RFC3339, out[i].ImportedAt)
		tj, e2 := time.Parse(time.RFC3339, out[j].ImportedAt)
		if e1 != nil || e2 != nil {
			return out[i].ImportedAt > out[j].ImportedAt // unparseable: string order
		}
		if !ti.Equal(tj) {
			return ti.After(tj)
		}
		return out[i].MatchID > out[j].MatchID // stable tie-break
	})
}
