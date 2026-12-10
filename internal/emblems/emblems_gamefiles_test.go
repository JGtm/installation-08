// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package emblems

import (
	"bytes"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

// TestEmblemsGameTSMNameplate draws the TSM 2025 nameplate (square emblem ThemeName -739208060 =
// 0xd3f09484, palette ConfigurationId -2073116681 = 0x846ebff7) and its square emblem from the
// installed game, writing both PNGs under %TEMP% to look at.
func TestEmblemsGameTSMNameplate(t *testing.T) {
	d := NewDrawer(weaponicons.NewTagReader())
	const theme, pal = 0xd3f09484, 0x846ebff7
	np, text, err := d.Nameplate(theme, pal, 196)
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(np))
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	if b.Dy() != 196 || b.Dx() < 1040 || b.Dx() > 1050 {
		t.Fatalf("nameplate %v, want 196 high and about 5.33 times as wide", b)
	}
	sq, err := d.Emblem(theme, pal, 256)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(os.TempDir(), "hindsight-emblems")
	_ = os.MkdirAll(dir, 0o755)
	_ = os.WriteFile(filepath.Join(dir, "tsm_nameplate.png"), np, 0o644)
	_ = os.WriteFile(filepath.Join(dir, "tsm_emblem.png"), sq, 0o644)
	t.Logf("nameplate %v text %s, written to %s", b.Size(), text, dir)
}
