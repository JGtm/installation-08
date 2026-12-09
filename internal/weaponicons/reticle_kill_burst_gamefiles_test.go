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

// TestReticleKillBurstFromGame builds the kill marker's burst (bitm eb1ce02e) from the install and
// checks it against the infinite-library's read (hud-reticle.md): 128x128, white, an X of light in A,
// opaque on the diagonals near the center and clear at the edges' middles. BURST_OUT keeps the file.
func TestReticleKillBurstFromGame(t *testing.T) {
	out := os.Getenv("BURST_OUT")
	if out == "" {
		out = t.TempDir()
	}
	ix := buildIndex("")
	if n, _, err := buildReticleKillBurst(context.Background(), ix, out); err != nil || n != 1 {
		t.Fatalf("build: %d files, %v", n, err)
	}
	f, err := os.Open(filepath.Join(out, "ReticleKillBurst.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	img, _, err := image.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	if b := img.Bounds(); b.Dx() != 128 || b.Dy() != 128 {
		t.Fatalf("size %v, want 128x128", b)
	}
	alpha := func(x, y int) uint32 { _, _, _, a := img.At(x, y).RGBA(); return a >> 8 }
	t.Logf("center %d, diagonal (48,48) %d (80,48) %d, edge middles (64,2) %d (2,64) %d", alpha(64, 64), alpha(48, 48), alpha(80, 48), alpha(64, 2), alpha(2, 64))
	if alpha(64, 64) < 128 || alpha(48, 48) < 64 || alpha(80, 48) < 64 {
		t.Errorf("the X is not lit at the center and on its diagonals")
	}
	if alpha(64, 2) > 16 || alpha(2, 64) > 16 {
		t.Errorf("the edge middles are not clear")
	}
}
