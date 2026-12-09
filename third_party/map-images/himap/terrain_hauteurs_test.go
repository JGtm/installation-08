package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): tests for terrain_hauteurs.go.

import (
	"encoding/base64"
	"encoding/binary"
	"testing"
)

// Two tiles of resolution 1 side by side: the grid shares their edge, puts world row y at the
// tile's row Resolution - y (assembleTerrain's flip), and starts at the first tile's corner.
func TestHauteursTerrainAssembleEtRetourne(t *testing.T) {
	tuile := func(bas, haut uint16) []byte {
		b := make([]byte, 8)
		// row 0 of the image is world row 1 (the top), row 1 is world row 0.
		binary.LittleEndian.PutUint16(b[0:], haut)
		binary.LittleEndian.PutUint16(b[2:], haut)
		binary.LittleEndian.PutUint16(b[4:], bas)
		binary.LittleEndian.PutUint16(b[6:], bas)
		return b
	}
	s := sourceTerrain{resolution: 1, position: [3]float64{0, 0, -2}, taille: [3]float64{8, 8, 4}}
	p := plageTerrain{x0: 3, x1: 4, y0: 5, y1: 5, origine: [2]float64{-4, -4}, pas: [2]float64{2, 2}}
	g := hauteursTerrain(7, s, p, []tuileTerrain{{X: 3, Y: 5, Hauteurs: tuile(10, 20)}, {X: 4, Y: 5, Hauteurs: tuile(10, 20)}})
	if g == nil || g.Largeur != 3 || g.Hauteur != 2 {
		t.Fatalf("grid %+v", g)
	}
	if g.Origine != [2]float64{2, 6} || g.Pas != [2]float64{2, 2} || g.Base != -2 || g.Amplitude != 4 {
		t.Fatalf("frame %+v", g)
	}
	if want := []uint16{10, 10, 10, 20, 20, 20}; !egauxU16(g.Valeurs, want) {
		t.Fatalf("values %v, want %v", g.Valeurs, want)
	}
	e := extrasHauteursTerrain(g)
	raw, err := base64.StdEncoding.DecodeString(e["values"].(string))
	if err != nil || len(raw) != 12 || binary.LittleEndian.Uint16(raw[6:]) != 20 {
		t.Fatalf("extras values %v %v", raw, err)
	}
}

// A grid longer than hauteursTerrainCote is published every k-th sample.
func TestHauteursTerrainPublieUnPasEntier(t *testing.T) {
	r := 128
	n := r + 1
	var tuiles []tuileTerrain
	for x := 0; x < 5; x++ {
		tuiles = append(tuiles, tuileTerrain{X: x, Hauteurs: make([]byte, n*n*2)})
	}
	p := plageTerrain{x0: 0, x1: 4, y0: 0, y1: 0, pas: [2]float64{0.2, 0.2}}
	g := hauteursTerrain(1, sourceTerrain{resolution: r}, p, tuiles)
	if g == nil || g.Largeur != 321 || g.Hauteur != 65 || g.Pas != [2]float64{0.4, 0.4} {
		t.Fatalf("grid %dx%d step %v", g.Largeur, g.Hauteur, g.Pas)
	}
}

func egauxU16(a, b []uint16) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
