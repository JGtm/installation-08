// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package store

import (
	"os"
	"path/filepath"
	"testing"
)

func writeLegacyFile(t *testing.T, path string, n int) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, n), 0o644); err != nil {
		t.Fatal(err)
	}
}

// The old variant texture store is removed once, with what it held counted; everything else in
// the data folder stays.
func TestRetireLegacyVariantTexturesRemovesOnlyThatFolder(t *testing.T) {
	dir := t.TempDir()
	writeLegacyFile(t, filepath.Join(dir, legacyVariantTexturesDir, "ab", "one.bin"), 100)
	writeLegacyFile(t, filepath.Join(dir, legacyVariantTexturesDir, "two.bin"), 50)
	keep := []string{
		filepath.Join(dir, "maps", "moda.glb"),
		filepath.Join(dir, "variant-textures-new", "x.bin"),
		filepath.Join(dir, "matches", "abc", "match.json"),
		filepath.Join(dir, "gamecms", "variant-textures", "y.json"),
	}
	for _, p := range keep {
		writeLegacyFile(t, p, 10)
	}

	n, err := RetireLegacyVariantTextures(dir)
	if err != nil || n != 150 {
		t.Fatalf("RetireLegacyVariantTextures = %d, %v; want 150, nil", n, err)
	}
	if _, err := os.Stat(filepath.Join(dir, legacyVariantTexturesDir)); !os.IsNotExist(err) {
		t.Fatalf("the legacy folder is still there (err=%v)", err)
	}
	for _, p := range keep {
		if _, err := os.Stat(p); err != nil {
			t.Errorf("%s was touched: %v", p, err)
		}
	}
	if n, err := RetireLegacyVariantTextures(dir); err != nil || n != 0 {
		t.Fatalf("second call = %d, %v; want 0, nil", n, err)
	}
}

// A file named like the folder, or a data folder without it, is left alone.
func TestRetireLegacyVariantTexturesLeavesWhatIsNotTheFolder(t *testing.T) {
	dir := t.TempDir()
	if n, err := RetireLegacyVariantTextures(dir); err != nil || n != 0 {
		t.Fatalf("empty data folder = %d, %v", n, err)
	}
	file := filepath.Join(dir, legacyVariantTexturesDir)
	writeLegacyFile(t, file, 5)
	if n, err := RetireLegacyVariantTextures(dir); err != nil || n != 0 {
		t.Fatalf("a plain file = %d, %v", n, err)
	}
	if _, err := os.Stat(file); err != nil {
		t.Fatalf("the file was removed: %v", err)
	}
}

// A link named like the folder is not followed: the link goes, its target stays.
func TestRetireLegacyVariantTexturesDoesNotFollowALink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "elsewhere")
	writeLegacyFile(t, filepath.Join(target, "precious.bin"), 7)
	if err := os.Symlink(target, filepath.Join(dir, legacyVariantTexturesDir)); err != nil {
		t.Skipf("no symlink here: %v", err)
	}
	if _, err := RetireLegacyVariantTextures(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(target, "precious.bin")); err != nil {
		t.Fatalf("the link's target lost its files: %v", err)
	}
}
