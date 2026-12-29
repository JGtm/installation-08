// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package texcompress

// The disk side of the encode cache of a data folder: where it lies, how much it may hold, and
// the trim that keeps it there. The folder may be shared by two servers: entries are written by
// temporary file and rename, and the trim accepts a file that is already gone or open elsewhere.

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// EncodeCacheMaxBytes is the most the entries of a data folder's encode cache take once no build
// uses it (a running build may go over it by what it writes).
const EncodeCacheMaxBytes int64 = 2 << 30

// encodeCacheMinFree is the free room on the cache's volume under which no entry is written: the
// cache must not take the space a build's own output needs.
const encodeCacheMinFree uint64 = 1 << 30

// encodeCacheTempMinAge is how old a temporary entry is before the trim takes it for one a killed
// build left.
const encodeCacheTempMinAge = 6 * time.Hour

var encodeCacheLimit = EncodeCacheMaxBytes // a variable so a test can set it

// EncodeCacheDir is the encode cache of data folder dataDir.
func EncodeCacheDir(dataDir string) string { return filepath.Join(dataDir, "cache", "ktx2") }

// cacheUse is, per cache folder, the builds of this process using it and whether it is being
// trimmed.
var cacheUse = struct {
	mu       sync.Mutex
	builds   map[string]int
	trimming map[string]bool
	stops    int // StopEncodeCacheTrims calls under way
	trims    sync.WaitGroup
}{builds: map[string]int{}, trimming: map[string]bool{}}

// UseEncodeCache is WithEncodeCache over the cache of data folder dataDir, for the length of one
// build: call done when the build ends. The last build to end trims the folder in the background;
// a build that starts meanwhile stops the trim.
func UseEncodeCache(ctx context.Context, dataDir string) (_ context.Context, done func()) {
	dir := EncodeCacheDir(dataDir)
	cacheUse.mu.Lock()
	cacheUse.builds[dir]++
	cacheUse.mu.Unlock()
	return WithEncodeCache(ctx, dir), sync.OnceFunc(func() { releaseEncodeCache(context.WithoutCancel(ctx), dir) })
}

func releaseEncodeCache(ctx context.Context, dir string) {
	cacheUse.mu.Lock()
	defer cacheUse.mu.Unlock()
	cacheUse.builds[dir]--
	if cacheUse.builds[dir] > 0 || cacheUse.trimming[dir] {
		return
	}
	cacheUse.trimming[dir] = true
	cacheUse.trims.Add(1)
	limit := encodeCacheLimit
	go func() {
		defer cacheUse.trims.Done()
		trimEncodeCache(ctx, dir, limit, func() bool {
			cacheUse.mu.Lock()
			defer cacheUse.mu.Unlock()
			return cacheUse.builds[dir] > 0 || cacheUse.stops > 0
		})
		cacheUse.mu.Lock()
		defer cacheUse.mu.Unlock()
		delete(cacheUse.trimming, dir)
	}()
}

// WaitEncodeCacheTrim waits for the trims under way: a command calls it before it exits.
func WaitEncodeCacheTrim() { cacheUse.trims.Wait() }

// StopEncodeCacheTrims stops the trims under way, at the entry they are on, and returns once they
// have ended: a process that closes leaves the rest of the folder to the next build's trim.
func StopEncodeCacheTrims() {
	stop := func(by int) {
		cacheUse.mu.Lock()
		defer cacheUse.mu.Unlock()
		cacheUse.stops += by
	}
	stop(1)
	defer stop(-1)
	cacheUse.trims.Wait()
}

type cacheFile struct {
	path string
	size int64
	used time.Time
}

// trimEncodeCache removes the least recently used entries of dir until they take limit bytes at
// most, and the temporary files of killed builds. It touches only files the cache wrote, and
// returns as soon as stop answers true.
func trimEncodeCache(ctx context.Context, dir string, limit int64, stop func() bool) {
	var entries []cacheFile
	var total int64
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		switch {
		case stop():
			return filepath.SkipAll
		case errors.Is(err, fs.ErrNotExist):
			return nil
		case err != nil:
			return err
		case !d.Type().IsRegular() || len(filepath.Base(filepath.Dir(path))) != 2:
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil // gone since the listing
		}
		switch name := d.Name(); {
		case strings.HasSuffix(name, ".bin"):
			entries = append(entries, cacheFile{path, info.Size(), info.ModTime()})
			total += info.Size()
		case strings.HasPrefix(name, ".") && strings.HasSuffix(name, ".tmp") && time.Since(info.ModTime()) > encodeCacheTempMinAge:
			removeCacheFile(ctx, path)
		}
		return nil
	})
	if err != nil {
		slog.WarnContext(ctx, "ktx2 encode cache: trim", "err", err)
		return
	}
	if total <= limit {
		return
	}
	slices.SortFunc(entries, func(a, b cacheFile) int { return a.used.Compare(b.used) })
	var removed int
	var freed int64
	for _, e := range entries {
		if total <= limit || stop() {
			break
		}
		if !removeCacheFile(ctx, e.path) {
			continue
		}
		total -= e.size
		freed += e.size
		removed++
	}
	slog.InfoContext(ctx, "ktx2 encode cache trimmed", "entries", removed, "bytes", freed, "left", total)
}

// removeCacheFile reports whether path is gone. A file another process holds open stays for a
// later trim.
func removeCacheFile(ctx context.Context, path string) bool {
	err := os.Remove(path)
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		return true
	}
	slog.DebugContext(ctx, "ktx2 encode cache: entry not removed", "file", path, "err", err)
	return false
}
