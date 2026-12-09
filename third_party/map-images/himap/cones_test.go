package himap

import (
	"encoding/binary"
	"image"
	"math"
	"testing"
)

func putF32Cone(b []byte, o int, v float32) {
	binary.LittleEndian.PutUint32(b[o:], math.Float32bits(v))
}

func putRefCone(b []byte, o int, id uint32, groupe string) {
	binary.LittleEndian.PutUint32(b[o+tagRefOffGlobalID:], id)
	g := o + tagRefOffGlobalID + refOffGroupe
	copy(b[g:], []byte{groupe[3], groupe[2], groupe[1], groupe[0]})
}

// synthConeRecord builds one synthetic light cone placement matching cones.go's layout.
func synthConeRecord(licn uint32, groupe string, intensite float32, flags byte) []byte {
	r := make([]byte, coneTaille)
	for k, v := range []float32{1, 2, 3} {
		putF32Cone(r, coneOffPosition+4*k, v)
	}
	putF32Cone(r, coneOffFacing, 0)
	putF32Cone(r, coneOffFacing+4, -math.Pi/2)
	putF32Cone(r, coneOffCouleur-4, 1)
	for k, v := range []float32{0.5, 0.6, 0.7} {
		putF32Cone(r, coneOffCouleur+4*k, v)
	}
	putF32Cone(r, coneOffIntens, intensite)
	putF32Cone(r, coneOffLongueur, 6)
	putF32Cone(r, coneOffLargeur, 2.5)
	for k, v := range []float32{1, 3, 40, 50} {
		putF32Cone(r, coneOffProche+4*k, v)
	}
	r[coneOffFlags] = flags
	putRefCone(r, coneOffRef, licn, groupe)
	return r
}

func TestLitCones(t *testing.T) {
	root := make([]byte, levlOffCones+tagBlockFieldSize)
	binary.LittleEndian.PutUint32(root[levlOffCones+compteTagBlock:], 4)
	var recs []byte
	recs = append(recs, synthConeRecord(0x45e64481, GroupeCone, 0.15, 0)...)
	recs = append(recs, synthConeRecord(0x45e64481, GroupeCone, 0.15, coneFlagEteint)...)
	recs = append(recs, synthConeRecord(0x45e64481, GroupeCone, 0, 0)...)
	recs = append(recs, synthConeRecord(0x45e64481, GroupeBitmap, 0.15, 0)...)
	tag := synthTagHimap([][]byte{root, recs}, synthLien{cible: 1, parent: 0, champ: levlOffCones})
	ti, err := meilleurTagInfo(tag)
	if err != nil {
		t.Fatal(err)
	}
	cs, err := litCones(ti)
	if err != nil {
		t.Fatal(err)
	}
	if len(cs) != 1 {
		t.Fatalf("%d cones, want 1: %+v", len(cs), cs)
	}
	c := cs[0]
	near := func(a, b float64) bool { return math.Abs(a-b) < 1e-5 }
	if c.Licn != 0x45e64481 || c.Position != [3]float64{1, 2, 3} || !near(c.Intensite, 0.15) ||
		c.Longueur != 6 || c.Largeur != 2.5 || c.Proche != [2]float64{1, 3} || c.Loin != [2]float64{40, 50} {
		t.Fatalf("cone %+v", c)
	}
	if !near(c.Couleur[0], 0.5) || !near(c.Couleur[1], 0.6) || !near(c.Couleur[2], 0.7) {
		t.Fatalf("color %v", c.Couleur)
	}
	if !near(c.Direction[0], 0) || !near(c.Direction[1], 0) || !near(c.Direction[2], -1) {
		t.Fatalf("direction %v, want straight down", c.Direction)
	}
}

func TestCibleAnimationCone(t *testing.T) {
	sc := shadersCones[0x80482331]
	periodique := FonctionJeu{Type: fonctionPeriodique, Min: 0, Max: 1, Periodiques: []Periodique{{Onde: 6, Frequence: 2, Max: 1}}}
	for _, c := range []struct {
		p    ParametreAnime
		want string
	}{
		{ParametreAnime{Sorte: AnimeDecalageX, Octet: 64, Periode: 45, Fonction: periodique}, "detailOffsetU"},
		{ParametreAnime{Sorte: AnimeDecalageY, Octet: 64, Periode: 30, Fonction: periodique}, "detailOffsetV"},
		{ParametreAnime{Sorte: AnimeEchelle, Octet: 64, Periode: 1, Fonction: periodique}, "detailScale"},
		{ParametreAnime{Sorte: AnimeDecalageX, Octet: 16, Periode: 1, Fonction: periodique}, "baseOffsetU"},
		{ParametreAnime{Sorte: AnimeValeur, Octet: 88, Periode: 1, Fonction: periodique}, "black"},
		{ParametreAnime{Sorte: AnimeValeur, Octet: 92, Periode: 1, Fonction: periodique}, "white"},
		{ParametreAnime{Sorte: AnimeValeur, Octet: 92, Entree: 2123449979, Periode: 20, Fonction: periodique}, ""},
		{ParametreAnime{Sorte: AnimeValeur, Octet: 92, Periode: 1, Fonction: FonctionJeu{Type: 8}}, ""},
		{ParametreAnime{Sorte: AnimeValeur, Octet: 112, Periode: 1, Fonction: periodique}, ""},
	} {
		if got := cibleAnimationCone(sc, c.p); got != c.want {
			t.Fatalf("%+v: %q, want %q", c.p, got, c.want)
		}
	}
	if got := cibleAnimationCone(shadersCones[0xc019fd05], ParametreAnime{Sorte: AnimeDecalageX, Octet: 64, Periode: 45, Fonction: periodique}); got != "" {
		t.Fatalf("shader without detail map: %q", got)
	}
}

func TestExtrasCones(t *testing.T) {
	doc := &gltfDoc{}
	bin := &tamponGLB{}
	img := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	dec := ConesDecodes{
		Definitions: map[uint32]DefinitionCone{
			0x2: {Base: 0xb1, Detail: 0xb2, TransformBase: [4]float64{1, 1, 0, 0}, Blanc: 1, AngleFondu: [2]float64{0.7, 0.35}, EcritIntensite: true, ExpositionManuelle: true, Exposition: 0.25,
				Animations: []AnimationCone{{Cible: "detailOffsetU", Periode: 45}}},
			0x1: {Base: 0xb1, TransformBase: [4]float64{1, 1, 0, 0}, Blanc: 1},
		},
		Images: map[uint32]*image.NRGBA{0xb1: img, 0xb2: img},
		SRGB:   map[uint32]bool{0xb1: true},
	}
	out := extrasCones(doc, bin, []ConeLumiere{
		{Licn: 0x2, Position: [3]float64{1, 2, 3}, Largeur: 2.5, Longueur: 6, Intensite: 0.15},
		{Licn: 0x1, Largeur: 1, Longueur: 1, Intensite: 1},
		{Licn: 0x9, Largeur: 1, Longueur: 1, Intensite: 1},
	}, dec)
	if out == nil {
		t.Fatal("no cones published")
	}
	kinds := out["kinds"].([]map[string]any)
	cones := out["cones"].([]map[string]any)
	if len(kinds) != 2 || len(cones) != 2 {
		t.Fatalf("%d kinds, %d cones", len(kinds), len(cones))
	}
	if kinds[0]["licn"] != "00000001" || kinds[1]["licn"] != "00000002" {
		t.Fatalf("kinds %v", kinds)
	}
	if _, ok := kinds[0]["detail"]; ok {
		t.Fatalf("kind without detail map has one: %v", kinds[0])
	}
	if kinds[0]["base"] != kinds[1]["base"] || kinds[1]["detail"] == nil || kinds[1]["baseSRGB"] != true || kinds[1]["detailSRGB"] != false {
		t.Fatalf("textures %v / %v", kinds[0], kinds[1])
	}
	if kinds[0]["writeLightingIntensity"] != false || kinds[1]["writeLightingIntensity"] != true {
		t.Fatalf("writeLightingIntensity %v / %v", kinds[0]["writeLightingIntensity"], kinds[1]["writeLightingIntensity"])
	}
	if kinds[1]["manualExposure"] != true || kinds[1]["exposureAmount"] != 0.25 || kinds[0]["manualExposure"] != false {
		t.Fatalf("manual exposure %v / %v", kinds[0], kinds[1])
	}
	if len(doc.Textures) != 2 {
		t.Fatalf("%d textures, want 2", len(doc.Textures))
	}
	if cones[0]["kind"] != 1 || cones[1]["kind"] != 0 || cones[0]["size"] != [2]float64{2.5, 6} {
		t.Fatalf("cones %v", cones)
	}
	if extrasCones(doc, bin, nil, dec) != nil || extrasCones(doc, bin, []ConeLumiere{{Licn: 0x9}}, dec) != nil {
		t.Fatal("cones without a decoded kind must publish nothing")
	}
}
