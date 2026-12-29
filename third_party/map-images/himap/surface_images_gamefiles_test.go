//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d): the stored images of painted surfaces against the pixels the
// GLBs carried before.
package himap

import (
	"context"
	"encoding/binary"
	"path/filepath"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/bitmapdecode"
)

// TestSurfaceImagesMatchPixels: every image of the first 40 weapons' painted surfaces, stored as the
// game's blocks, decodes to the pixels LitBitmap reads: exactly from BC7, within 3 of 255 from BC1
// (its thirds are 21 and 43 of 64 in BC7; its three-color blocks are encoded), a normal map's green
// turned within 1. Its levels go down to 1 x 1, each of the bytes its size takes.
func TestSurfaceImagesMatchPixels(t *testing.T) {
	racine, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	levels, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	a, err := OuvreArsenal(racine, filepath.Join(levels, "sgh_blueprint", "sgh_blueprint-rtx-new.module"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	ctx := context.Background()
	roster, err := a.RosterArmes(ctx)
	if err != nil {
		t.Fatal(err)
	}
	s := a.SurfaceImages(func([]byte, string) (string, error) { return "", nil }, nil)
	keys := map[surfaceImageKey]bool{}
	for _, id := range roster[:min(len(roster), 40)] {
		m, err := a.Arme(ctx, id)
		if err != nil {
			continue
		}
		for _, mat := range m.Materiaux {
			if mat.Surface == nil {
				continue
			}
			for i, b := range []uint32{mat.Surface.ASG, mat.Surface.MasqueA, mat.Surface.MasqueB, mat.Surface.Normale} {
				if b != 0 {
					keys[surfaceImageKey{b, 512, i == 3}] = true
				}
			}
		}
	}
	bc7, _ := bitmapdecode.Lookup(formatBC7)
	bc5, _ := bitmapdecode.Lookup(formatBC5S)
	type shape struct {
		format int
		oblong bool
	}
	seen := map[shape]int{}
	encoded := 0
	var apart [4]int // the texels by how far they are, 3 or more last
	for k := range keys {
		b, _, err := litBlocsBC(a.geo, k.id, k.side, true)
		if err != nil {
			t.Fatal(err)
		}
		if b == nil || (b.Format == formatBC5S) != k.normal {
			encoded++
			continue
		}
		data, _, err := s.read(k)
		if err != nil {
			t.Fatal(err)
		}
		_, _, files := ktx2Lu(t, data)
		w, h := b.Niveaux[0].L, b.Niveaux[0].H
		if int(binary.LittleEndian.Uint32(data[20:])) != w || int(binary.LittleEndian.Uint32(data[24:])) != h {
			t.Fatalf("%08x: file of another size than %d x %d", k.id, w, h)
		}
		for i, l := range files {
			if want := (max(w>>i, 1) + 3) / 4 * ((max(h>>i, 1) + 3) / 4) * 16; len(l) != want {
				t.Fatalf("%08x level %d: %d bytes, want %d", k.id, i, len(l), want)
			}
		}
		if want := 1 + log2(max(w, h)); len(files) != want {
			t.Fatalf("%08x: %d levels of %d x %d, want %d", k.id, len(files), w, h, want)
		}
		tex, err := LitBitmap(a.geo, k.id, k.side)
		if err != nil {
			t.Fatal(err)
		}
		want, fm, canaux, most := tex.Image, bc7, 4, 0
		switch b.Format {
		case formatBC1:
			most = 3
		case formatBC5S:
			want, fm, canaux, most = normaleGLTF(tex.Image), bc5, 2, 1
		}
		got, err := fm.Decode(files[0], w, h, bitmapdecode.Tight)
		if err != nil {
			t.Fatal(err)
		}
		off, worst := 0, 0
		for i := 0; i < len(got.Pix); i += 4 {
			d := 0
			for c := range canaux {
				d = max(d, int(got.Pix[i+c])-int(want.Pix[i+c]), int(want.Pix[i+c])-int(got.Pix[i+c]))
			}
			if d > most {
				off++
			}
			worst = max(worst, d)
			apart[min(d, 3)]++
		}
		if off > 16*b.Reencodes {
			t.Errorf("%08x (format %d, %d x %d): %d texels off by more than %d (up to %d), %d blocks encoded", k.id, b.Format, w, h, off, most, worst, b.Reencodes)
		}
		seen[shape{b.Format, w != h}]++
	}
	t.Logf("%d images: %v as blocks (format, oblong), %d encoded; texels 0, 1, 2, 3 and more off: %v", len(keys), seen, encoded, apart)
	if seen[shape{formatBC1, true}] == 0 || seen[shape{formatBC5S, true}] == 0 {
		t.Error("no oblong bitmap among them")
	}
}

func log2(n int) (k int) {
	for ; n > 1; n >>= 1 {
		k++
	}
	return k
}
