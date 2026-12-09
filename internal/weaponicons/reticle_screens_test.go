// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"
)

// A reticle-screens.json from before the sights' screens (no version) is stale; the current one is not.
func TestReticleScreensCurrent(t *testing.T) {
	dir := t.TempDir()
	if reticleScreensCurrent(dir) {
		t.Fatal("no file reads current")
	}
	path := filepath.Join(dir, ReticleScreensName)
	if err := os.WriteFile(path, []byte(`{"template":{},"weapons":{},"bitmaps":{}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if reticleScreensCurrent(dir) {
		t.Fatal("a file without a version reads current")
	}
	if err := os.WriteFile(path, []byte(`{"version":5,"scopes":{}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if !reticleScreensCurrent(dir) {
		t.Fatal("a current file reads stale")
	}
}

// The HUD route serves a sprite frame's file (reticle-<id>-<frame>.png) and nothing looser.
func TestIsReticleBitmapFileFrames(t *testing.T) {
	for name, want := range map[string]bool{
		"reticle-707a0e95.png": true, "reticle-707a0e95-3.png": true, "reticle-707a0e95-0.png": false,
		"reticle-707a0e95-x.png": false, "reticle-707a0e9-3.png": false, "reticle-707a0e95-3.jpg": false,
	} {
		if got := IsReticleBitmapFile(name); got != want {
			t.Errorf("%s: %v, want %v", name, got, want)
		}
	}
}

// The viewer re-fetches a file older than its RETICLE_SCREENS_VERSION while the HUD set rebuilds, so
// the two versions must move together.
func TestReticleScreensVersionMatchesTheViewer(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "web", "src", "features", "match-replay", "model", "reticleScreens.ts"))
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`export const RETICLE_SCREENS_VERSION = (\d+)`).FindSubmatch(src)
	if m == nil {
		t.Fatal("RETICLE_SCREENS_VERSION not found in reticleScreens.ts")
	}
	if v, _ := strconv.Atoi(string(m[1])); v != ReticleScreensVersion {
		t.Fatalf("viewer expects version %d, the build writes %d", v, ReticleScreensVersion)
	}
}
