package himap

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"math"
	"testing"
)

func proche32(a, b float32) bool { return math.Abs(float64(a-b)) < 1e-3 }

// LOCAL-CHANGE (infinite-theater-3d, onyx): the gradient's order is the terrain pass's, packed
// alpha 0 / 0.5 / 1 -> +112 / +96 / +160 (the viewer's bas / milieu / haut).
func TestDegradeTerrainSuitLOrdreDuJeu(t *testing.T) {
	c96, c112, c160 := [3]float32{0.1, 0, 0}, [3]float32{0, 0.2, 0}, [3]float32{0, 0, 0.3}
	haut, milieu, bas := degradeTerrain([3][3]float32{c96, c112, c160})
	if bas != c112 || milieu != c96 || haut != c160 {
		t.Fatalf("bas %v milieu %v haut %v, want +112 %v, +96 %v, +160 %v", bas, milieu, haut, c112, c96, c160)
	}
}

func TestDemiFlottantLitLesConstantesDesProgrammes(t *testing.T) {
	for h, want := range map[uint16]float32{0x3c00: 1, 0x3800: 0.5, 0x3266: 0.2, 0x38cd: 0.6, 0x3d00: 1.25, 0x0000: 0, 0xbc00: -1} {
		if got := demiFlottant32(h); !proche32(got, want) {
			t.Errorf("demiFlottant32(%#x) = %v, want %v", h, got, want)
		}
	}
}

// A program from Live Fire: band(R4; 0.2..0.6, fade 0.2 each side).
func TestEvalueProgrammeBande(t *testing.T) {
	prog := []uint32{0x01000004, 0x0a003266, 0x0a0038cd, 0x0a003266, 0x0a003266, 0x17000000}
	for x, want := range map[float32]float32{0: 0, 0.1: 0.5, 0.4: 1, 0.7: 0.5, 0.9: 0} {
		got, ok := evalueProgramme(prog, func(slot int) float32 {
			if slot != 16 {
				t.Fatalf("slot %d read, want 16 (texture 4, red)", slot)
			}
			return x
		})
		if !ok || !proche32(got, want) {
			t.Errorf("x=%v: %v %v, want %v", x, got, ok, want)
		}
	}
}

// (1 - 0.6 * R4) * band(G4), the shape of Live Fire's masked layers: texture 4's red is slot
// 16, its green slot 17.
func TestEvalueProgrammeMultiplieEtInverse(t *testing.T) {
	prog := []uint32{0x01000004, 0x0a0038cd, 0x0d000000, 0x12000000, 0x02000004, 0x0a003266, 0x0a0038cd, 0x0a003266, 0x0a003266, 0x17000000, 0x0d000000}
	got, ok := evalueProgramme(prog, func(slot int) float32 { return map[int]float32{16: 0.5, 17: 0.4}[slot] })
	if !ok || !proche32(got, 0.7) {
		t.Fatalf("got %v %v, want 0.7", got, ok)
	}
}

func TestEvalueProgrammeLerpSmoothstepEtRegistres(t *testing.T) {
	// lerp(0.5, 1, R5) * smoothstep(0.5, 1, R6): textures 5 and 6 start at slots 20 and 24.
	prog := []uint32{0x0a003800, 0x0a003c00, 0x01000005, 0x19000000, 0x0a003800, 0x0a003c00, 0x01000006, 0x14000000, 0x0d000000}
	got, ok := evalueProgramme(prog, func(slot int) float32 { return map[int]float32{20: 1, 24: 0.75}[slot] })
	if !ok || !proche32(got, 0.5) {
		t.Fatalf("got %v %v, want 0.5", got, ok)
	}
}

func TestEvalueProgrammeRefuseLeMalForme(t *testing.T) {
	lit := func(int) float32 { return 1 }
	for _, prog := range [][]uint32{{0x99000000}, {0x0d000000}, {0x0a003c00, 0x0a003c00}, {0x01000010}} {
		if _, ok := evalueProgramme(prog, lit); ok {
			t.Errorf("%x accepted", prog)
		}
	}
	if got, ok := evalueProgramme([]uint32{0x0a003d00}, lit); !ok || got != 1 {
		t.Errorf("result not clamped: %v %v", got, ok)
	}
}

func TestMasqueSequentielRendLesPoidsNormalises(t *testing.T) {
	g := [terrainGroupesMax]float32{0.4, 0.3, 0.2, 0.1}
	m := masqueSequentiel(g)
	// Replay the viewer's blend: start on group 1, mix toward k by m[k-1].
	parts := [terrainGroupesMax]float32{1}
	for k := 1; k < terrainGroupesMax; k++ {
		for j := 0; j < k; j++ {
			parts[j] *= 1 - m[k-1]
		}
		parts[k] = m[k-1]
	}
	for k := range g {
		if !proche32(parts[k], g[k]) {
			t.Fatalf("group %d weight %v, want %v (mask %v)", k, parts[k], g[k], m)
		}
	}
}

// LOCAL-CHANGE (infinite-theater-3d, onyx): Live Fire's Material Layer Data records (rtrn
// 42df53c4): entry 8 flags 3, amplitude 3, contrast 10; entry 6 flags 0 (no bombing in the game).
func TestBombeDeDonneesLitLesDrapeaux(t *testing.T) {
	if b := bombeDeDonnees(3, 3, 10); b == nil || b.Amplitude != 3 || b.Contraste != 10 || !b.Hauteur {
		t.Fatalf("flags 3: %+v", b)
	}
	if b := bombeDeDonnees(1, 12, 20); b == nil || b.Hauteur {
		t.Fatalf("flags 1: %+v", b)
	}
	for _, c := range [][3]float32{{0, 7.25, 10}, {2, 3, 10}, {3, 0, 10}, {3, 3, 0}, {3, float32(math.NaN()), 10}} {
		if b := bombeDeDonnees(uint32(c[0]), c[1], c[2]); b != nil {
			t.Errorf("%v: %+v, want none", c, b)
		}
	}
}

// LOCAL-CHANGE (infinite-theater-3d, onyx): a bombed terrain layer exports its bombing, and a
// height-aware one reads its packed map with the raw blue in alpha (the gradient's texture too).
func TestCoucheBombeeExporteSaBombe(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	copy(img.Pix, []byte{10, 20, 30, 40})
	tex := map[uint32]Texture{7: {Image: img}}
	cg := &couchesGLB{}
	k := Couche{Sorte: CoucheDegrade, Bitmap: 7, Controle: 7, Opacite: 1, Bombe: &BombeCouche{Amplitude: 3, Contraste: 10, Hauteur: true}}
	desc, err := cg.couche(&gltfDoc{}, &tamponGLB{}, k, tex, sansDecoupe{}, false)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(desc.couche)
	if !bytes.Contains(raw, []byte(`"bombe":[3,10,1]`)) {
		t.Fatalf("export %s", raw)
	}
	if _, ok := cg.images[cleImage{7, imageControleHauteur}]; !ok || len(cg.images) != 1 {
		t.Fatalf("images %v, want the packed map once with its height", cg.images)
	}
	k.Bombe = &BombeCouche{Amplitude: 3, Contraste: 10}
	cg = &couchesGLB{}
	desc, err = cg.couche(&gltfDoc{}, &tamponGLB{}, k, tex, sansDecoupe{}, false)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ = json.Marshal(desc.couche)
	if !bytes.Contains(raw, []byte(`"bombe":[3,10,0]`)) {
		t.Fatalf("export %s", raw)
	}
	if _, ok := cg.images[cleImage{7, imageControle}]; !ok {
		t.Fatalf("images %v, want the plain control", cg.images)
	}
}

func TestGroupesPaletteRegroupeParCouleur(t *testing.T) {
	aire := []float64{10, 50, 5, 30, 1, 0}
	couleur := [][3]float32{{0.1, 0.2, 0}, {0.3, 0.2, 0.1}, {0.1, 0.2, 0}, {0.5, 0.5, 0.5}, {0.3, 0.2, 0.1}, {0, 0, 1}}
	groupe, reps := groupesPalette(aire, couleur)
	if len(reps) != 3 || reps[0] != 1 || reps[1] != 3 || reps[2] != 0 {
		t.Fatalf("reps %v", reps)
	}
	want := []int{2, 0, 2, 1, 0}
	for i, g := range want {
		if groupe[i] != g {
			t.Errorf("entry %d in group %d, want %d", i, groupe[i], g)
		}
	}
}

func TestCoucheHauteurTerrainExporteSesReglages(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	copy(img.Pix, []byte{10, 20, 30, 40})
	tex := map[uint32]Texture{7: {Image: img}}
	cg := &couchesGLB{}
	// No bombing: the height blend alone asks the packed map's raw blue.
	k := Couche{Sorte: CoucheDegrade, Bitmap: 7, Controle: 7, Opacite: 1, HauteurTerrain: &HauteurTerrain{Echelle: 1.75, Largeur: 0.25}}
	desc, err := cg.couche(&gltfDoc{}, &tamponGLB{}, k, tex, sansDecoupe{}, false)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(desc.couche)
	if !bytes.Contains(raw, []byte(`"hauteurTerrain":[1.75,0.25]`)) {
		t.Fatalf("export %s", raw)
	}
	if _, ok := cg.images[cleImage{7, imageControleHauteur}]; !ok || len(cg.images) != 1 {
		t.Fatalf("images %v, want the packed map once with its height", cg.images)
	}
}

func TestGroupesEnOrdrePaletteRenumerote(t *testing.T) {
	// Live Fire's grouping: representatives 8, 1, 6, 0 (largest first).
	groupe := []int{3, 1, 1, 0, 0, 3, 2, 2, 0, 0, 3, 1, 1}
	g, reps := groupesEnOrdrePalette(groupe, []int{8, 1, 6, 0})
	if want := []int{0, 1, 6, 8}; fmt.Sprint(reps) != fmt.Sprint(want) {
		t.Fatalf("reps %v, want %v", reps, want)
	}
	if want := []int{0, 1, 1, 3, 3, 0, 2, 2, 3, 3, 0, 1, 1}; fmt.Sprint(g) != fmt.Sprint(want) {
		t.Fatalf("groups %v, want %v", g, want)
	}
}

func TestTerrainCoordonneesCouchesDuJeu(t *testing.T) {
	g, err := assembleTerrain([]tuileTerrain{{Hauteurs: make([]byte, 8)}}, parametresTerrain{Resolution: 1, Pas: [2]float64{1, 1}, Origine: [3]float64{2, 4, 0}, Amplitude: 1, Materiau: 1})
	if err != nil {
		t.Fatal(err)
	}
	// Vertex 0 sits at world (2, 4) (Origine), vertex 1 one cell along x.
	uv := g.UV[jeuUVNiveau]
	if len(uv) < 4 || uv[0] != 2.5 || uv[1] != -5 || uv[2] != 3.75 || uv[3] != -5 {
		t.Fatalf("layer UVs %v, want world x 1.25 and y -1.25", uv)
	}
	if u := g.UV[0]; len(u) < 2 || u[0] != 2 || u[1] != 4 {
		t.Fatalf("set 0 %v, want world x and y", u)
	}
}
