// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package firstperson

// write.go holds the atomic file write the library build uses (temp name then rename, so a
// reader never sees a half-written GLB or a torn index). The images the rigs and the arm pieces
// share are in a depot (internal/texdepot).

import (
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"
)

// ioWriter is the slice of the write target writeFile needs.
type ioWriter = interface{ Write([]byte) (int, error) }

// axesGLB is the axis mapping the view reads from every GLB's extras, under the key "axes"
// (the same string the map and weapon builds publish).
const axesGLB = "gltf(x, y, z) = halo(x, z, -y)"

// axesGLBKey is the extras key of the axis mapping.
const axesGLBKey = "axes"

// RigWeaponKey is the material extras key a rig sets (true) on its weapon's raw, styled
// hard surfaces: the viewer paints them with the weapon's coating and tells them from the
// arms (also raw) by it.
const RigWeaponKey = "rigWeapon"

// tempCount numbers this process's temporary files.
var tempCount atomic.Int64

// writeFile writes what `write` produces under a temporary name then renames it, and returns
// its size. A crash mid-write never leaves a torn file.
func writeFile(path string, write func(ioWriter) error) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return 0, fmt.Errorf("directory: %w", err)
	}
	// Its own name for each write: rigs built side by side share images, and two writers of one
	// temporary file broke each other's rename (4 of 26 rigs on a first open, 2026-12-24).
	tmp := fmt.Sprintf("%s.%d-%d.tmp", path, os.Getpid(), tempCount.Add(1))
	f, err := os.Create(tmp) //nolint:gosec // cache path, set by the caller
	if err != nil {
		return 0, fmt.Errorf("create: %w", err)
	}
	if err := write(f); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return 0, err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return 0, fmt.Errorf("close: %w", err)
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return 0, fmt.Errorf("rename: %w", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		return 0, fmt.Errorf("written file unreadable: %w", err)
	}
	return info.Size(), nil
}

// writeFileIfAbsent atomically writes data to path only when path is not present; it
// returns whether it wrote. A file from a previous (possibly interrupted) build is kept
// as is, so a build is resumable: the files already built are the ones on disk.
func writeFileIfAbsent(path string, data []byte) (bool, error) {
	if _, err := os.Stat(path); err == nil {
		return false, nil
	}
	_, err := writeFile(path, func(w ioWriter) error {
		_, werr := w.Write(data)
		return werr
	})
	if err != nil && becomesWhole(path, int64(len(data))) {
		return false, nil
	}
	return err == nil, err
}

// isWhole: the file is there at its full size.
func isWhole(path string, size int64) bool {
	info, err := os.Stat(path)
	return err == nil && info.Size() == size
}

// becomesWhole: after a write that failed, whether another writer of the same content put the file
// there. Windows refuses one of two renames onto the same name while the other is under way.
func becomesWhole(path string, size int64) bool {
	for range 10 {
		if isWhole(path, size) {
			return true
		}
		time.Sleep(10 * time.Millisecond)
	}
	return false
}
