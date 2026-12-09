// LOCAL-CHANGE (infinite-theater-3d, onyx): textures_natives.go's choice of the layer textures
// kept at native size on a High build.
package himap

import "testing"

// quad adds to `g` a flat square of side `cote` meters for material `mat`, its layer set 2 spanning
// [0, uv] on both axes (uv 0: a collapsed set).
func quad(g *GroupeMaillage, mat uint32, cote, uv float32) {
	base := uint32(len(g.Sommets) / 3)
	for _, p := range [][2]float32{{0, 0}, {1, 0}, {1, 1}, {0, 1}} {
		g.Sommets = append(g.Sommets, p[0]*cote, p[1]*cote, 0)
		for s := 0; s < NJeuxUV; s++ {
			if s == 2 {
				g.UV[s] = append(g.UV[s], p[0]*uv, p[1]*uv)
			} else {
				g.UV[s] = append(g.UV[s], 0, 0)
			}
		}
	}
	if g.Indices == nil {
		g.Indices = map[uint32][]uint32{}
	}
	g.Indices[mat] = append(g.Indices[mat], base, base+1, base+2, base, base+2, base+3)
}

func couchesDe(bitmap uint32, tiling float32) *Couches {
	return &Couches{JeuUV: 2, Couches: []Couche{{Bitmap: bitmap, Transfo: Transfo{Echelle: [2]float32{tiling, tiling}}}}}
}

func TestTexturesNatives(t *testing.T) {
	const (
		stretched = 0xa // 100 m square, 2 UV: 0.02 UV/m, 20.5 texels/m at 1024: native
		tiled     = 0xb // same surface, tiling 4: 81.9 texels/m: capped
		far       = 0xc // 10 km square, 1 UV: 0.1 texels/m, far geometry: capped
		collapsed = 0xd // only on a collapsed layer set: no density, capped
		mixed     = 0xe // 20.5 texels/m on one material, 2048 on another: the lowest decides, native
		uncut     = 0xf // 1024 native under a 1024 cap: nothing to keep
		sliver    = 0x10 // only on a 0.25 m² material: does not count, capped
	)
	m := &MaillageMonde{Materiaux: map[uint32]Materiau{}}
	add := func(mat uint32, c *Couches, side, uv float32) {
		m.Materiaux[mat] = Materiau{ID: mat, Couches: c}
		quad(&m.Structure, mat, side, uv)
	}
	add(1, couchesDe(stretched, 1), 100, 2)
	add(2, couchesDe(tiled, 4), 100, 2)
	add(3, couchesDe(far, 1), 10000, 1)
	add(4, couchesDe(collapsed, 1), 100, 0)
	add(5, couchesDe(mixed, 1), 100, 2)
	add(6, couchesDe(mixed, 1), 100, 200)
	add(7, couchesDe(uncut, 1), 100, 2)
	add(8, couchesDe(sliver, 1), 0.5, 0.0001)
	sizes := map[uint32]int{stretched: 2048, tiled: 2048, far: 4096, collapsed: 2048, mixed: 2048, uncut: 1024, sliver: 2048}
	got, added := m.texturesNatives(func(id uint32) (int, int, bool) { s, ok := sizes[id]; return s, s, ok }, 1024)
	if want := int64(2 * (2048*2048 - 1024*1024)); added != want {
		t.Errorf("added texels = %d, want %d", added, want)
	}
	want := map[uint32]bool{stretched: true, mixed: true}
	for id := range sizes {
		if got[id] != want[id] {
			t.Errorf("bitmap %#x native = %v, want %v", id, got[id], want[id])
		}
	}
}

func TestCoteAuPlafond(t *testing.T) {
	for _, c := range []struct{ w, h, cote, ww, wh int }{
		{2048, 2048, 1024, 1024, 1024},
		{4096, 1024, 1024, 1024, 256},
		{512, 512, 1024, 512, 512},
		{2048, 2048, coteNative, 2048, 2048},
	} {
		if w, h := coteAuPlafond(c.w, c.h, c.cote); w != c.ww || h != c.wh {
			t.Errorf("coteAuPlafond(%d, %d, %d) = %d x %d, want %d x %d", c.w, c.h, c.cote, w, h, c.ww, c.wh)
		}
	}
}
