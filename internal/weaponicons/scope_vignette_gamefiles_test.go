// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package weaponicons

import (
	"context"
	"image"
	_ "image/png"
	"os"
	"path/filepath"
	"testing"
)

// TestScopeVignetteFromGame builds the Shock Rifle scope's vignette mask from the install and
// checks its shape against the infinite-library's read (scope-zoom.md): 512x512, the middle row
// opaque to x=28 and clear at x=100, the middle column opaque to y=48 and clear at y=92, and the
// diagonal opaque to (140,140), clear at (180,180). SCOPE_OUT keeps the written file.
func TestScopeVignetteFromGame(t *testing.T) {
	out := os.Getenv("SCOPE_OUT")
	if out == "" {
		out = t.TempDir()
	}
	ix := buildIndex("")
	if n, _, err := buildScopeVignettes(context.Background(), ix, out); err != nil || n != 1 {
		t.Fatalf("build: %d files, %v", n, err)
	}
	f, err := os.Open(filepath.Join(out, "ScopeVignette-shock.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	img, _, err := image.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	if b.Dx() != 512 || b.Dy() != 512 {
		t.Fatalf("size %v, want 512x512", b)
	}
	alpha := func(x, y int) uint32 { _, _, _, a := img.At(x, y).RGBA(); return a >> 8 }
	t.Logf("row 256: x0 %d x28 %d x60 %d x100 %d; col 256: y48 %d y92 %d; diag 140 %d 180 %d; center %d",
		alpha(0, 256), alpha(28, 256), alpha(60, 256), alpha(100, 256), alpha(256, 48), alpha(256, 92), alpha(140, 140), alpha(180, 180), alpha(256, 256))
	for _, c := range []struct {
		x, y   int
		opaque bool
	}{{0, 256, true}, {28, 256, true}, {100, 256, false}, {256, 48, true}, {256, 92, false}, {140, 140, true}, {180, 180, false}, {256, 256, false}, {511, 256, true}} {
		a := alpha(c.x, c.y)
		// The Library's opaque points sit at the top of the ramp (249 at x=28, 242 at the diagonal).
		if c.opaque && a < 240 || !c.opaque && a > 5 {
			t.Errorf("alpha at (%d,%d) = %d, want opaque=%v", c.x, c.y, a, c.opaque)
		}
	}
}
