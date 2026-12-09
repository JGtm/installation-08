package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

// recordPlacement fabrique un record de placement de `stride` octets.
func recordPlacement(stride int, tag uint32, groupe string, pos, rot [3]float32, echelle float32) []byte {
	r := make([]byte, stride)
	binary.LittleEndian.PutUint32(r[placOffTag:], tag)
	copy(r[placOffGroupe:], []byte{groupe[3], groupe[2], groupe[1], groupe[0]})
	for k := 0; k < 3; k++ {
		binary.LittleEndian.PutUint32(r[placOffPosition+4*k:], math.Float32bits(pos[k]))
		binary.LittleEndian.PutUint32(r[placOffRotation+4*k:], math.Float32bits(rot[k]))
	}
	binary.LittleEndian.PutUint32(r[placOffEchelle:], math.Float32bits(echelle))
	return r
}

// TestLisBlocPlacements : un bloc dont tous les records nomment un groupe pose se lit ; un bloc
// d'un autre groupe, ou melange, ne se lit pas.
func TestLisBlocPlacements(t *testing.T) {
	const stride = 0x60
	bloc := append(recordPlacement(stride, 0xAB, "mach", [3]float32{1, 2, 3}, [3]float32{0.5, 0, 0}, 1),
		recordPlacement(stride, 0xCD, "mach", [3]float32{4, 5, 6}, [3]float32{0, 0, 0}, 2.5)...)
	got := lisBlocPlacements(bloc, stride)
	if len(got) != 2 || got[0].Tag != 0xAB || got[0].Groupe != "mach" || got[0].Position != [3]float64{1, 2, 3} ||
		got[0].Lacet != 0.5 || got[1].Echelle != 2.5 {
		t.Fatalf("placements %+v", got)
	}
	if lisBlocPlacements(recordPlacement(stride, 1, "effe", [3]float32{}, [3]float32{}, 1), stride) != nil {
		t.Fatal("un bloc d'effets n'est pas un bloc de placements")
	}
	melange := append(recordPlacement(stride, 1, "bloc", [3]float32{}, [3]float32{}, 1),
		recordPlacement(stride, 2, "effe", [3]float32{}, [3]float32{}, 1)...)
	if lisBlocPlacements(melange, stride) != nil {
		t.Fatal("un bloc melange n'est pas un bloc de placements")
	}
}

// TestVariantePlacement : le nom de variante se lit a +0x194 d'un record assez long, 0 sinon.
func TestVariantePlacement(t *testing.T) {
	long := recordPlacement(placOffVariante+4, 1, "bloc", [3]float32{}, [3]float32{}, 1)
	binary.LittleEndian.PutUint32(long[placOffVariante:], 0x69ca01eb)
	if got := lisBlocPlacements(long, len(long)); len(got) != 1 || got[0].Variante != 0x69ca01eb {
		t.Fatalf("variante %+v", got)
	}
	if got := lisBlocPlacements(recordPlacement(0x60, 1, "bloc", [3]float32{}, [3]float32{}, 1), 0x60); got[0].Variante != 0 {
		t.Fatalf("record court : %+v", got)
	}
}

// TestDonneesMultiJoueur : le compteur du bloc `multiplayer data` (a la fin du record) marque
// un placement de mode de jeu ; un record trop court ne le porte pas.
func TestDonneesMultiJoueur(t *testing.T) {
	// Un record assez long pour porter le bloc (20 octets a la fin).
	stride := placTailleMinMJ
	r := recordPlacement(stride, 1, "mach", [3]float32{}, [3]float32{}, 1)
	// Compteur a 0 : pas de donnees multi-joueur.
	if got := lisBlocPlacements(r, stride); len(got) != 1 || got[0].DonneesMultiJoueur {
		t.Fatalf("sans MJ : %+v", got)
	}
	// Compteur a 1 : donnees multi-joueur.
	binary.LittleEndian.PutUint32(r[stride-4:], 1)
	if got := lisBlocPlacements(r, stride); len(got) != 1 || !got[0].DonneesMultiJoueur {
		t.Fatalf("avec MJ : %+v", got)
	}
	// Un record trop court : pas de bloc.
	if got := lisBlocPlacements(recordPlacement(0x200, 1, "mach", [3]float32{}, [3]float32{}, 1), 0x200); got[0].DonneesMultiJoueur {
		t.Fatalf("record court : %+v", got)
	}
}

// TestPermutationDeLaRegion : la variante choisit la permutation qu'elle nomme ; une region
// qu'elle ne nomme pas garde la premiere ; un nom que la region ne porte pas ne dessine rien.
func TestPermutationDeLaRegion(t *testing.T) {
	r := Region{Name: 0xA, Permutations: []Permutation{{Name: 0x1, SectionIndex: 0}, {Name: 0x2, SectionIndex: 30}}}
	if p, ok := permutationDeLaRegion(r, nil); !ok || p.SectionIndex != 0 {
		t.Fatalf("defaut : %+v %v", p, ok)
	}
	if p, ok := permutationDeLaRegion(r, VarianteModele{0xA: 0x2}); !ok || p.SectionIndex != 30 {
		t.Fatalf("variante : %+v %v", p, ok)
	}
	if p, ok := permutationDeLaRegion(r, VarianteModele{0xB: 0x2}); !ok || p.SectionIndex != 0 {
		t.Fatalf("region non nommee : %+v %v", p, ok)
	}
	if _, ok := permutationDeLaRegion(r, VarianteModele{0xA: 0x9}); ok {
		t.Fatal("permutation absente du mode : rien a dessiner")
	}
}

// TestResoutVariante (onyx, fix/default-variant): the game's three steps (decode/q-variant
// 39fbff42): the placement's name when the hlmt has it, else the object's +0x70, else the hlmt's
// variants[0] (Live Fire's S7 pad fca8a400: ring 811b3953, not 876b85dc).
func TestResoutVariante(t *testing.T) {
	r := Region{Name: 0xA, Permutations: []Permutation{{Name: 0x1, SectionIndex: 0}, {Name: 0x2, SectionIndex: 30}}}
	lecteur := func(variantes map[uint32]VarianteModele, rang0 VarianteModele) lecteurVariante {
		return lecteurVariante{
			nom: func(nom uint32) (VarianteModele, bool) {
				v, ok := variantes[nom]
				return v, ok
			},
			rang0: func() (VarianteModele, bool) { return rang0, rang0 != nil },
		}
	}
	lit := lecteur(map[uint32]VarianteModele{0x77: {0xA: 0x1}, 0x55: {0xA: 0x2}}, VarianteModele{0xA: 0x2})
	// 1. The placement's name, present.
	if v, repli := resoutVariante(0x77, 0x55, lit); repli || v[0xA] != 0x1 {
		t.Fatalf("named variant: %v %v", v, repli)
	}
	// 2. Name 0, +0x70 set; and a name the hlmt lacks retries with +0x70.
	for _, nom := range []uint32{0, 0x99} {
		if v, repli := resoutVariante(nom, 0x55, lit); !repli || v[0xA] != 0x2 {
			t.Fatalf("name %x, +0x70: %v %v", nom, v, repli)
		}
	}
	// 3. Name 0, +0x70 zero: variants[0], even when it is not each region's first permutation.
	v, repli := resoutVariante(0, 0, lit)
	if p, ok := permutationDeLaRegion(r, v); !repli || !ok || p.SectionIndex != 30 {
		t.Fatalf("variants[0]: %+v %v %v", p, ok, repli)
	}
	// No variant at all: nil, the first permutations.
	if v, repli := resoutVariante(0, 0, lecteur(nil, nil)); v != nil || !repli {
		t.Fatalf("no variant: %v %v", v, repli)
	}
	// A permutation the mode lacks keeps the region's first (INFERRED, open in the game).
	sans, n := sansPermutationsManquantes([]Region{r}, VarianteModele{0xA: 0x9, 0xB: 0x3})
	if p, ok := permutationDeLaRegion(r, sans); n != 1 || !ok || p.SectionIndex != 0 || sans[0xB] != 0x3 {
		t.Fatalf("missing permutation: %v %d %+v %v", sans, n, p, ok)
	}
}

// TestInstancePlacement : le lacet tourne l'avant autour de Z, le tangage le leve, l'echelle
// s'applique avant la base.
func TestInstancePlacement(t *testing.T) {
	proche := func(a, b [3]float64) bool {
		for k := range a {
			if math.Abs(a[k]-b[k]) > 1e-9 {
				return false
			}
		}
		return true
	}
	in := PlacementScenario{Position: [3]float64{10, 0, 0}, Lacet: math.Pi / 2, Echelle: 2}.Instance()
	if !proche(in.Forward, [3]float64{0, 1, 0}) || !proche(in.Left, [3]float64{-1, 0, 0}) || !proche(in.Up, [3]float64{0, 0, 1}) {
		t.Fatalf("lacet : %v %v %v", in.Forward, in.Left, in.Up)
	}
	if w := in.LocalToWorld([3]float64{1, 0, 0}); !proche(w, [3]float64{10, 2, 0}) {
		t.Fatalf("pose %v", w)
	}
	in = PlacementScenario{Tangage: math.Pi / 2, Echelle: 1}.Instance()
	if !proche(in.Forward, [3]float64{0, 0, 1}) || !proche(in.Up, [3]float64{-1, 0, 0}) {
		t.Fatalf("tangage : %v %v", in.Forward, in.Up)
	}
}

// TestVitre : un materiau de la passe transparente sans couche, ou au shader de verre, est une
// vitre, publiee translucide et marquee ; un decalque de la passe transparente garde ses couches
// et reste opaque.
func TestVitre(t *testing.T) {
	table := map[uint32]Materiau{
		0xA: {ID: 0xA, PasseTransparente: true},
		0xB: {ID: 0xB, PasseTransparente: true, Couches: &Couches{}},
		0xC: {ID: 0xC, Verre: true, Melange: MelangeAlpha},
		0xE: {ID: 0xE, Verre: true, PasseTransparente: true, Couches: &Couches{}},
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the glass block with an opaque blend mode,
		// outside the transparent pass, is solid (Recharge's Whirlpool slats, 385e202f).
		0xD: {ID: 0xD, Shader: 0xff2a209d, Verre: true, Melange: MelangeOpaque, Couches: &Couches{}},
	}
	for _, id := range []uint32{0xA, 0xC, 0xE} {
		if g := materiauGLTF(id, table); g.AlphaMode != "BLEND" || g.Extras["vitre"] != true {
			t.Fatalf("vitre %x : %+v", id, g)
		}
	}
	for _, id := range []uint32{0xB, 0xD} {
		if g := materiauGLTF(id, table); g.AlphaMode != "OPAQUE" || g.Extras["vitre"] != nil {
			t.Fatalf("opaque %x : %+v", id, g)
		}
	}
}

// TestVitresConstatees : le constat en jeu l'emporte sur les marqueurs lus.
func TestVitresConstatees(t *testing.T) {
	var vitre uint32
	for id, v := range vitresConstatees {
		if v {
			vitre = id
		}
	}
	if vitre == 0 {
		t.Fatal("la table doit porter un constat de vitre")
	}
	if !(Materiau{ID: vitre}).Vitre() {
		t.Fatalf("%08x constatee vitre, lue opaque", vitre)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): Recharge's 8bc0a3d0, once listed opaque, reads
	// opaque from its data (glass block, opaque blend mode, not in the transparent pass).
	if (Materiau{ID: 0x8bc0a3d0, Shader: 0xff2a209d, Verre: true, Melange: MelangeOpaque, Couches: &Couches{}}).Vitre() {
		t.Fatal("8bc0a3d0 reads glass")
	}
}
