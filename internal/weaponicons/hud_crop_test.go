// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"encoding/json"
	"image"
	"os"
	"path/filepath"
	"testing"
)

// TestHudIndexCarriesGlyphCrop: index.json names each glyph's crop box in its source image, and a
// set whose index lacks it is not ready (rebuilt once).
func TestHudIndexCarriesGlyphCrop(t *testing.T) {
	dir := t.TempDir()
	entries := []hudName{{Index: 0, Atlas: 0xa2dcd69e, File: "Frag.png", Game: "Frag"}}
	decoded := map[string]hudDecoded{"Frag.png": {im: bitmImg{W: 128, H: 128}, crop: image.Rect(30, 12, 98, 116)}}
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
	want := hudIndexEntry{Index: 0, File: "Frag.png", GameName: "Frag", Source: "a2dcd69e", SourceW: 128, SourceH: 128, CropX: 30, CropY: 12, CropW: 68, CropH: 104}
	if len(got) != 1 || got[0] != want {
		t.Fatalf("index = %+v, want %+v", got, want)
	}
	if !hudIndexHasCrop(dir) {
		t.Fatal("an index with crop boxes reads as lacking them")
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(`[{"index":0,"file":"Frag.png","source_w":128}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	if hudIndexHasCrop(dir) {
		t.Fatal("an index without crop boxes reads as current")
	}
}
