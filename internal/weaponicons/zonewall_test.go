// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// zoneWallFixture is one 2x2 bitmap per role of `set` whose texel (1, 0) carries four distinct channels.
func zoneWallFixture(set zoneWallSet, curve int) map[string]zoneWallBitmap {
	got := map[string]zoneWallBitmap{}
	for i, t := range set.Textures {
		img := image.NewNRGBA(image.Rect(0, 0, 2, 2))
		img.SetNRGBA(1, 0, color.NRGBA{R: uint8(10 + i), G: 77, B: 200, A: 31})
		got[t.Role] = zoneWallBitmap{img: img, curve: curve, format: "bc7_unorm"}
	}
	return got
}

// readZoneWallIndex reads a written index.
func readZoneWallIndex(t *testing.T, path string) ZoneWallIndex {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var ix ZoneWallIndex
	if err := json.Unmarshal(raw, &ix); err != nil {
		t.Fatal(err)
	}
	return ix
}

// TestWriteZoneWallKeepsChannels: each PNG holds its bitmap's four channels exactly (the shaders
// read single channels), and each wall's index names every file with its curve.
func TestWriteZoneWallKeepsChannels(t *testing.T) {
	for _, set := range zoneWallSets {
		out := t.TempDir()
		n, _, err := writeZoneWall(out, set, zoneWallFixture(set, bitmCurveSRGB))
		if err != nil || n != len(set.Textures)+1 {
			t.Fatalf("%s: writeZoneWall = %d files, %v", set.Name, n, err)
		}
		for i, tx := range set.Textures {
			f, err := os.Open(filepath.Join(out, tx.Stem+".png"))
			if err != nil {
				t.Fatal(err)
			}
			img, err := png.Decode(f)
			_ = f.Close()
			if err != nil {
				t.Fatal(err)
			}
			if c := color.NRGBAModel.Convert(img.At(1, 0)).(color.NRGBA); c != (color.NRGBA{R: uint8(10 + i), G: 77, B: 200, A: 31}) {
				t.Errorf("%s texel = %v, channels not kept", tx.Stem, c)
			}
		}
		ix := readZoneWallIndex(t, filepath.Join(out, set.IndexFile))
		if len(ix.Textures) != len(set.Textures) {
			t.Errorf("%s: %d textures in the index, want %d", set.Name, len(ix.Textures), len(set.Textures))
		}
	}
}

// TestWriteZoneWallIndexEntries: the two walls' indexes name their materials and bitmaps.
func TestWriteZoneWallIndexEntries(t *testing.T) {
	out := t.TempDir()
	if _, _, err := writeZoneWall(out, hillWallSet, zoneWallFixture(hillWallSet, bitmCurveSRGB)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := writeZoneWall(out, strongholdWallSet, zoneWallFixture(strongholdWallSet, bitmCurveSRGB)); err != nil {
		t.Fatal(err)
	}
	hill := readZoneWallIndex(t, filepath.Join(out, zoneWallIndexFile))
	if hill.Materials["cylinder"] != "ddf152c1" || hill.Materials["box"] != "1fecdb71" {
		t.Errorf("hill materials = %v", hill.Materials)
	}
	p := hill.Textures["pattern_tex"]
	if p.File != "ZoneWall-pattern.png" || p.Tag != "05a50b05" || !p.SRGB || p.Curve != 5 || p.Width != 2 || p.Format != "bc7_unorm" {
		t.Errorf("pattern_tex entry = %+v", p)
	}
	sh := readZoneWallIndex(t, filepath.Join(out, strongholdWallIndexFile))
	if sh.Materials["cylinder"] != "40970501" || sh.Materials["box"] != "03abdcd4" {
		t.Errorf("stronghold materials = %v", sh.Materials)
	}
	for role, tag := range map[string]string{"boundrymask": "9faaa92b", "dissolvetex": "48db3689", "worldpatterntex": "b527d70c"} {
		if e := sh.Textures[role]; e.Tag != tag || e.File == "" {
			t.Errorf("stronghold %s = %+v, want bitm %s", role, e, tag)
		}
	}
}

// TestWriteZoneWallCurve: only curve 5 is sRGB; any other curve is plain data.
func TestWriteZoneWallCurve(t *testing.T) {
	out := t.TempDir()
	if _, _, err := writeZoneWall(out, hillWallSet, zoneWallFixture(hillWallSet, 0)); err != nil {
		t.Fatal(err)
	}
	if readZoneWallIndex(t, filepath.Join(out, zoneWallIndexFile)).Textures["band_tex"].SRGB {
		t.Error("curve 0 read as sRGB")
	}
}

// TestWriteZoneWallMissingRole: a bitmap missing fails, and no index is written (the set stays
// not ready and is rebuilt).
func TestWriteZoneWallMissingRole(t *testing.T) {
	for _, set := range zoneWallSets {
		out := t.TempDir()
		got := zoneWallFixture(set, bitmCurveSRGB)
		delete(got, set.Textures[0].Role)
		if _, _, err := writeZoneWall(out, set, got); err == nil {
			t.Fatalf("%s: a missing bitmap did not fail", set.Name)
		}
		if _, err := os.Stat(filepath.Join(out, set.IndexFile)); err == nil {
			t.Errorf("%s written without all its bitmaps", set.IndexFile)
		}
	}
}

// TestHudFileNamesIncludeZoneWall: the route serves both walls' bitmaps.
func TestHudFileNamesIncludeZoneWall(t *testing.T) {
	names := HudFileNames()
	for _, stem := range []string{"ZoneWall-pattern", "ZoneWall-dissolve", "ZoneWall-scan", "ZoneWall-band",
		"StrongholdWall-boundary", "StrongholdWall-dissolve", "StrongholdWall-pattern"} {
		if !slices.Contains(names, stem) {
			t.Errorf("HudFileNames lacks %s", stem)
		}
	}
}
