// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package weaponicons

import (
	"context"
	"encoding/json"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

// TestZoneWallFromGame builds both walls' bitmaps from the install and checks what the decode
// (infinite-library zone-walls-and-objectives.md) says of them: the hill's pattern_tex 1024 x 1024
// BC7; the Strongholds boundrymask 512 x 512 B8G8R8A8, its R channel (the top border's term),
// and every bitmap decoded with its curve read. ZONE_OUT keeps the written files.
func TestZoneWallFromGame(t *testing.T) {
	out := os.Getenv("ZONE_OUT")
	if out == "" {
		out = t.TempDir()
	}
	ix := buildIndex("")
	if n, _, err := buildZoneWall(context.Background(), ix, out); err != nil || n != 11 {
		t.Fatalf("build: %d files, %v", n, err)
	}
	read := func(name string) ZoneWallIndex {
		raw, err := os.ReadFile(filepath.Join(out, name))
		if err != nil {
			t.Fatal(err)
		}
		var zw ZoneWallIndex
		if err := json.Unmarshal(raw, &zw); err != nil {
			t.Fatal(err)
		}
		for role, tx := range zw.Textures {
			t.Logf("%s %s: %s bitm %s %dx%d %s curve %d srgb %v", name, role, tx.File, tx.Tag, tx.Width, tx.Height, tx.Format, tx.Curve, tx.SRGB)
		}
		return zw
	}
	if p := read(zoneWallIndexFile).Textures["pattern_tex"]; p.Width != 1024 || p.Height != 1024 || p.Format != "bc7_unorm" {
		t.Errorf("pattern_tex = %+v, want 1024 x 1024 bc7_unorm", p)
	}
	b := read(strongholdWallIndexFile).Textures["boundrymask"]
	if b.Width != 512 || b.Height != 512 || b.Format != "b8g8r8a8_unorm" {
		t.Errorf("boundrymask = %+v, want 512 x 512 b8g8r8a8_unorm", b)
	}
	f, err := os.Open(filepath.Join(out, b.File))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(f)
	_ = f.Close()
	if err != nil {
		t.Fatal(err)
	}
	// The channels as written (8-bit, before any sRGB view): R's largest value, and G down a column.
	r := img.Bounds()
	maxR := uint32(0)
	for y := r.Min.Y; y < r.Max.Y; y++ {
		for x := r.Min.X; x < r.Max.X; x++ {
			if cr, _, _, _ := img.At(x, y).RGBA(); cr>>8 > maxR {
				maxR = cr >> 8
			}
		}
	}
	t.Logf("boundrymask: max R = %d", maxR)
	for _, y := range []int{0, 64, 128, 192, 256, 320, 384, 448, 511} {
		_, g, _, a := img.At(r.Dx()/2, y).RGBA()
		t.Logf("boundrymask row %d (v %.3f): G %d A %d", y, (float64(y)+0.5)/float64(r.Dy()), g>>8, a>>8)
	}
}
