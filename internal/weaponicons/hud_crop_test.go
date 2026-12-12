// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"encoding/json"
	"image"
	"os"
	"path/filepath"
	"testing"
)

// TestHudIndexCarriesGlyphCrop: index.json names each glyph's crop box in its source image and a
// grenade's alt sprite (file and crop), and a set whose index lacks either, or whose alt files are
// missing, is not ready (rebuilt once).
func TestHudIndexCarriesGlyphCrop(t *testing.T) {
	dir := t.TempDir()
	entries := []hudName{
		{Index: 0, Atlas: 0xa2dcd69e, File: "Frag.png", Game: "Frag"},
		{Index: 0, Atlas: 0xc6b7ad41, File: "Thruster.png", Game: "Thruster"},
	}
	decoded := map[string]hudDecoded{
		"Frag.png": {im: bitmImg{W: 128, H: 128}, crop: image.Rect(30, 12, 98, 116),
			alt: &hudDecodedAlt{file: "Frag-alt.png", atlas: grenadeAltSprite, im: bitmImg{W: 128, H: 128}, crop: image.Rect(0, 10, 100, 118)}},
		"Thruster.png": {im: bitmImg{W: 100, H: 100}, crop: image.Rect(0, 11, 100, 100)},
	}
	if err := writeHudIndex(dir, entries, decoded); err != nil {
		t.Fatal(err)
	}
	blob, err := os.ReadFile(filepath.Join(dir, "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	var got []hudIndexEntry
	if err := json.Unmarshal(blob, &got); err != nil {
		t.Fatal(err)
	}
	wantAlt := hudIndexAlt{File: "Frag-alt.png", Source: "baf9c258", SourceW: 128, SourceH: 128, CropX: 0, CropY: 10, CropW: 100, CropH: 108}
	if len(got) != 2 || got[0].Alt == nil || *got[0].Alt != wantAlt {
		t.Fatalf("index = %+v, want Frag's alt %+v", got, wantAlt)
	}
	frag := got[0]
	frag.Alt = nil
	want := hudIndexEntry{Index: 0, File: "Frag.png", GameName: "Frag", Source: "a2dcd69e", SourceW: 128, SourceH: 128, CropX: 30, CropY: 12, CropW: 68, CropH: 104}
	if frag != want {
		t.Fatalf("Frag = %+v, want %+v", frag, want)
	}
	if got[1].Alt != nil {
		t.Fatalf("Thruster has an alt %+v, want none", got[1].Alt)
	}
	// The alt files are missing: not current.
	if hudIndexHasCrop(dir) {
		t.Fatal("a set without its alt files reads as current")
	}
	for stem := range hudAltSources {
		if err := os.WriteFile(filepath.Join(dir, hudAltFile(stem)), []byte("png"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if !hudIndexHasCrop(dir) {
		t.Fatal("an index with crop boxes and alt sprites reads as lacking them")
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(`[{"index":0,"file":"Frag.png","source_w":128,"crop_w":68}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	if hudIndexHasCrop(dir) {
		t.Fatal("an index without alt sprites reads as current")
	}
}

// TestHudAltSourcesAreTheGrenades: every grenade (and only a grenade) has the alt sprite baf9c258,
// and its file is served.
func TestHudAltSourcesAreTheGrenades(t *testing.T) {
	names := map[string]bool{}
	for _, n := range HudFileNames() {
		names[n] = true
	}
	for stem, src := range hudSources {
		alt, ok := hudAltSources[stem]
		grenade := src.atlas == 0xa2dcd69e
		if ok != grenade || (ok && alt != 0xbaf9c258) {
			t.Errorf("%s: alt %08x (%v), grenade %v", stem, alt, ok, grenade)
		}
		if ok && !names[stem+"-alt"] {
			t.Errorf("HudFileNames lacks %s-alt", stem)
		}
	}
}
