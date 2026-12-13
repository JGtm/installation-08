// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
)

// legacyVariantTexturesDir is the folder under the data directory where scenes before 0.2 kept
// the variant layer's textures. The scene no longer reads it, counts it or cleans it.
const legacyVariantTexturesDir = "variant-textures"

// RetireLegacyVariantTextures removes <dir>\variant-textures, the old variant texture store, and
// returns the bytes it held (0 when there is none). It removes that one real folder and nothing
// else: a file or a link of that name is not touched (a link would lead outside the data
// directory). It logs what it removes; a failure to remove is returned after the log, and the
// next start tries again.
func RetireLegacyVariantTextures(dir string) (int64, error) {
	path := filepath.Join(dir, legacyVariantTexturesDir)
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if info.Mode()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
		// A link or junction: unlink it only, never follow it.
		slog.Info("legacy variant texture store is a link, removing the link only", "path", path)
		return 0, os.Remove(path)
	}
	if !info.IsDir() {
		return 0, nil
	}
	var size int64
	_ = filepath.WalkDir(path, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if fi, err := d.Info(); err == nil {
			size += fi.Size()
		}
		return nil
	})
	if err := os.RemoveAll(path); err != nil {
		slog.Error("legacy variant texture store not removed", "path", path, "err", err)
		return 0, err
	}
	slog.Info("removed the legacy variant texture store", "path", path, "bytes", size)
	return size, nil
}
