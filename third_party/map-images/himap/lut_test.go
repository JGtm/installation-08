// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, ported from The Library's
// mapextractor/internal/himap/lut_test.go (infinite-library 85a64c2, 2026-11-22).
package himap

import "testing"

// TestExtrasGrade: the levelupGrade extra carries each named LUT as a texture with its reference,
// size and format; a LUT with no reference is absent; nil carries nothing.
func TestExtrasGrade(t *testing.T) {
	if v := extrasGrade(nil, nil, nil); v != nil {
		t.Fatalf("nil grade: %v", v)
	}
	doc := &gltfDoc{}
	bin := &tamponGLB{}
	lut1 := LUT{Taille: [3]int{2, 2, 2}, Format: "r16g16b16a16_float", Lineaire: make([]float32, 2*2*2*4)}
	v := extrasGrade(doc, bin, &Grade{LUT1ID: 0xbba3c6c3, LUT1: lut1})
	if v == nil {
		t.Fatal("nil extras")
	}
	if s, ok := v["formula"].(string); !ok || s == "" {
		t.Fatalf("formula: %v", v["formula"])
	}
	if _, ok := v["lut2"]; ok {
		t.Fatal("lut2 present without a reference")
	}
	e, ok := v["lut1"].(map[string]any)
	if !ok {
		t.Fatal("lut1 missing")
	}
	if id, _ := e["bitmap"].(uint32); id != 0xbba3c6c3 {
		t.Fatalf("bitmap %v", e["bitmap"])
	}
	if size, _ := e["size"].([3]int); size != [3]int{2, 2, 2} {
		t.Fatalf("size %v", e["size"])
	}
	if tex, _ := e["texture"].(int); tex != 0 {
		t.Fatalf("texture %v", e["texture"])
	}
	if len(doc.Textures) != 1 || len(doc.Images) != 1 {
		t.Fatalf("textures %d images %d", len(doc.Textures), len(doc.Images))
	}
}

// TestExtrasGradeDropsLUT2: LUT2 is never exported, even when the Grade carries it — its bitm is
// not proven to feed a grading LUT (docs/SOLVED.md). A Grade with no LUT1 carries nothing at all.
func TestExtrasGradeDropsLUT2(t *testing.T) {
	doc, bin := &gltfDoc{}, &tamponGLB{}
	lut1 := LUT{Taille: [3]int{2, 2, 2}, Format: "r16g16b16a16_float", Lineaire: make([]float32, 2*2*2*4)}
	lut2 := LUT{Taille: [3]int{4, 4, 1}, Format: "bc1_unorm", Lineaire: make([]float32, 4*4*1*4)}
	v := extrasGrade(doc, bin, &Grade{LUT1ID: 0xbba3c6c3, LUT1: lut1, LUT2ID: 0x00404fb1, LUT2: lut2})
	if _, ok := v["lut2"]; ok {
		t.Fatal("lut2 exported: its bitm is not proven to feed a grading LUT")
	}
	if _, ok := v["lut1"]; !ok {
		t.Fatal("lut1 missing")
	}
	if v2 := extrasGrade(doc, bin, &Grade{LUT2ID: 0x00404fb1, LUT2: lut2}); v2 != nil {
		t.Fatalf("no LUT1: expected nil, got %v", v2)
	}
}

// TestLUTEchantillonLattice: Echantillon at the exact lattice coordinates of an identity-like
// cube (texel (x, y, z) stores (x, y, z) normalized) returns the stored texel exactly, for every
// lattice point of a 4x4x4 cube.
func TestLUTEchantillonLattice(t *testing.T) {
	n := 4
	l := LUT{Taille: [3]int{n, n, n}, Lineaire: make([]float32, n*n*n*4)}
	for z := 0; z < n; z++ {
		for y := 0; y < n; y++ {
			for x := 0; x < n; x++ {
				i := ((z*n+y)*n + x) * 4
				l.Lineaire[i], l.Lineaire[i+1], l.Lineaire[i+2], l.Lineaire[i+3] =
					float32(x)/float32(n-1), float32(y)/float32(n-1), float32(z)/float32(n-1), 1
			}
		}
	}
	for z := 0; z < n; z++ {
		for y := 0; y < n; y++ {
			for x := 0; x < n; x++ {
				r, g, b, a := l.Echantillon(float64(x)/float64(n-1), float64(y)/float64(n-1), float64(z)/float64(n-1))
				want := [4]float32{float32(x) / float32(n-1), float32(y) / float32(n-1), float32(z) / float32(n-1), 1}
				got := [4]float32{r, g, b, a}
				if got != want {
					t.Fatalf("lattice (%d,%d,%d): got %v want %v", x, y, z, got, want)
				}
			}
		}
	}
}

// TestLUTAxisOrder: proves the axis order end to end through Echantillon (not just by
// construction): a 2x2x2 cube with a distinct marker color at the max-X, max-Y and max-Z corner
// (all other texels black) must give back the X-marker for input (1,0,0), the Y-marker for
// (0,1,0) and the Z-marker for (0,0,1) — matching the shader's own SampleLevel coordinate order
// (coord0 from the graded color's R, coord1 from G, coord2 from B; d8d54cf5 listing :423/:448), R
// on X, G on Y, B on Z. A wrong axis assignment would retrieve the wrong corner's marker here.
func TestLUTAxisOrder(t *testing.T) {
	n := 2
	l := LUT{Taille: [3]int{n, n, n}, Lineaire: make([]float32, n*n*n*4)}
	markerX := [3]float32{0.80, 0.04, 0.04} // reddish
	markerY := [3]float32{0.04, 0.80, 0.04} // greenish
	markerZ := [3]float32{0.04, 0.04, 0.80} // bluish
	set := func(x, y, z int, c [3]float32) {
		i := ((z*n+y)*n + x) * 4
		l.Lineaire[i], l.Lineaire[i+1], l.Lineaire[i+2], l.Lineaire[i+3] = c[0], c[1], c[2], 1
	}
	set(1, 0, 0, markerX)
	set(0, 1, 0, markerY)
	set(0, 0, 1, markerZ)
	close := func(got [3]float32, want [3]float32) bool {
		for c := range 3 {
			if d := got[c] - want[c]; d < -1e-6 || d > 1e-6 {
				return false
			}
		}
		return true
	}
	cases := []struct {
		name    string
		r, g, b float64
		want    [3]float32
	}{
		{"R", 1, 0, 0, markerX},
		{"G", 0, 1, 0, markerY},
		{"B", 0, 0, 1, markerZ},
	}
	for _, c := range cases {
		r, g, b, _ := l.Echantillon(c.r, c.g, c.b)
		got := [3]float32{r, g, b}
		if !close(got, c.want) {
			t.Fatalf("input %s corner (%v,%v,%v): got %v, want the %s marker %v",
				c.name, c.r, c.g, c.b, got, c.name, c.want)
		}
	}
	// Corner (1, 0, 0) must come out reddish, as the brief asks explicitly.
	r, g, b, _ := l.Echantillon(1, 0, 0)
	if !(r > g && r > b) {
		t.Fatalf("corner (1,0,0) = (%v,%v,%v) does not read reddish", r, g, b)
	}
}

// TestLUTStrip: the strip flattens the cube, B slices stacked, one row per G step; a linear
// value within [0, 1] survives the sRGB round trip of the white point 1 encoding.
func TestLUTStrip(t *testing.T) {
	n := 2
	l := LUT{Taille: [3]int{n, n, n}, Format: "r16g16b16a16_float", Lineaire: make([]float32, n*n*n*4)}
	for b := 0; b < n; b++ {
		for g := 0; g < n; g++ {
			for r := 0; r < n; r++ {
				i := (b*n+g)*n + r
				l.Lineaire[i*4], l.Lineaire[i*4+1], l.Lineaire[i*4+2], l.Lineaire[i*4+3] =
					float32(r)/float32(n-1), float32(g)/float32(n-1), float32(b)/float32(n-1), 1
			}
		}
	}
	img := l.Strip()
	if img.Rect.Dx() != n || img.Rect.Dy() != n*n {
		t.Fatalf("strip %v", img.Rect)
	}
	for b := 0; b < n; b++ {
		for g := 0; g < n; g++ {
			for r := 0; r < n; r++ {
				x, y := r, b*n+g
				R, G, B, A := img.At(x, y).RGBA()
				got := [4]uint16{uint16(R), uint16(G), uint16(B), uint16(A)}
				want := [4]uint16{uint16(float32(r) / float32(n-1) * 65535), uint16(float32(g) / float32(n-1) * 65535),
					uint16(float32(b) / float32(n-1) * 65535), 65535}
				for c := range got {
					if d := int(got[c]) - int(want[c]); d < -256 || d > 256 {
						t.Fatalf("pixel (%d,%d) channel %d: %d want %d", x, y, c, got[c], want[c])
					}
				}
			}
		}
	}
}
