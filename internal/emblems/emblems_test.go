// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package emblems

import (
	"errors"
	"testing"
)

func TestEmblemsLinearToSRGB(t *testing.T) {
	for _, c := range []struct {
		in   float32
		want uint8
	}{{0, 0}, {1, 255}, {-1, 0}, {2, 255}, {0.0031308, 10}, {0.25, 137}} {
		if got := linearToSRGB8(c.in); got != c.want {
			t.Errorf("linearToSRGB8(%v) = %d, want %d", c.in, got, c.want)
		}
	}
	if got := hexSRGB([3]float32{1, 0, 0.25}); got != "#ff0089" {
		t.Errorf("hexSRGB = %s", got)
	}
}

func TestEmblemsNameplateTable(t *testing.T) {
	m, err := parseNameplateTable("# c\n0104e12d fea43de3\r\n\nd3f09484 04a78c79\n")
	if err != nil {
		t.Fatal(err)
	}
	if len(m) != 2 || m[0x0104e12d] != 0xfea43de3 || m[0xd3f09484] != 0x04a78c79 {
		t.Fatalf("pairs %v", m)
	}
	if _, err := parseNameplateTable("zz 01\n"); err == nil {
		t.Error("bad line accepted")
	}
	emb, err := parseNameplateTable(nameplateTableText)
	if err != nil {
		t.Fatal(err)
	}
	if len(emb) != 557 || emb[0xd3f09484] != 0x04a78c79 {
		t.Fatalf("embedded table: %d pairs, d3f09484 -> %08x", len(emb), emb[0xd3f09484])
	}
}

// TestEmblemsRaster draws two layers on a 4x2 card: slot 0 fills the whole card, then slot 1 the
// left half (two triangles sharing an edge, no seam); slot 2 is empty and must not draw.
func TestEmblemsRaster(t *testing.T) {
	art := &vectorArt{
		width: 2,
		vertices: []vectorVertex{
			{0, 0, 0}, {1, 0, 0}, {1, 1, 0}, {0, 1, 0}, // full card
			{0, 0, 1}, {0.5, 0, 1}, {0.5, 1, 1}, {0, 1, 1}, // left half
			{0.5, 0, 2}, {1, 0, 2}, {1, 1, 2}, // empty slot over the right
		},
		indices: []uint16{0, 1, 2, 0, 2, 3, 0, 1, 2, 0, 2, 3, 0, 1, 2},
		layers:  []vectorLayer{{0, 0, 6}, {4, 6, 6}, {8, 12, 3}},
	}
	for i, l := range art.layers {
		if err := art.checkLayer(l); err != nil {
			t.Fatalf("layer %d: %v", i, err)
		}
	}
	colors := [][3]float32{{1, 0, 0}, {0, 0, 1}, noColor}
	img, err := renderRect(art, colors, 4, 2)
	if err != nil {
		t.Fatal(err)
	}
	for y := 0; y < 2; y++ {
		for x := 0; x < 4; x++ {
			c := img.NRGBAAt(x, y)
			if c.A != 255 {
				t.Errorf("(%d,%d) alpha %d", x, y, c.A)
			}
			if x < 2 && (c.R != 0 || c.B != 255) {
				t.Errorf("(%d,%d) %v, want blue", x, y, c)
			}
			if x >= 2 && (c.R != 255 || c.B != 0) {
				t.Errorf("(%d,%d) %v, want red", x, y, c)
			}
		}
	}
	if _, err := renderRect(art, colors, 0, 2); err == nil {
		t.Error("zero width accepted")
	}
	if err := art.checkLayer(vectorLayer{8, 12, 6}); err == nil {
		t.Error("layer past the indices accepted")
	}
}

// TestEmblemsMalformedTag: garbage bytes give an error, never a panic.
func TestEmblemsMalformedTag(t *testing.T) {
	junk := make([]byte, 300)
	for i := range junk {
		junk[i] = byte(i * 7)
	}
	if _, err := readEmblemList(junk); err == nil {
		t.Error("embl from junk")
	}
	if _, err := readVectorArt(junk); err == nil {
		t.Error("vart from junk")
	}
	if !errors.Is(error(ErrNotFound), ErrNotFound) {
		t.Fatal("ErrNotFound")
	}
}
