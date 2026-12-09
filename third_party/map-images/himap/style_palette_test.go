package himap

// Tests of the palette style (styleDePalette, rangStyle, zonesNommees, PosesVariante.zonesPalette)
// on made-up tags: no byte of a game tag.

import (
	"encoding/binary"
	"math"
	"testing"
)

var lePalette = binary.LittleEndian

// synthStyleList builds a mwsy whose styles are named `noms`, style i on palette `palettes[i]`,
// each with one region `region` of one layer named `couche`.
func synthStyleList(noms, palettes []uint32, region, couche uint32) []byte {
	root := make([]byte, 0xB0)
	lePalette.PutUint32(root[mwsyOffStyles+tagBlockCountOffset:], uint32(len(noms)))
	styles := make([]byte, len(noms)*mwsyTailleStyle)
	regions := make([]byte, len(noms)*mwsyTailleStyleR)
	couches := make([]byte, len(noms)*mwsyTailleCouche)
	blocs := [][]byte{root, styles}
	liens := []synthLien{{1, 0, mwsyOffStyles}}
	for i, n := range noms {
		st := styles[i*mwsyTailleStyle:]
		lePalette.PutUint32(st, n)
		lePalette.PutUint32(st[mwsyOffPalette:], palettes[i])
		lePalette.PutUint32(st[mwsyOffRegionsS+tagBlockCountOffset:], 1)
		re := regions[i*mwsyTailleStyleR:]
		lePalette.PutUint32(re, region)
		lePalette.PutUint32(re[mwsyOffCouches+tagBlockCountOffset:], 1)
		lePalette.PutUint32(couches[i*mwsyTailleCouche+mwsyOffNomCouche:], couche)
		// one regions block and one layers block per style, so each nested link has its own target
		r, c := len(blocs), len(blocs)+1
		blocs = append(blocs, regions[i*mwsyTailleStyleR:(i+1)*mwsyTailleStyleR], couches[i*mwsyTailleCouche:(i+1)*mwsyTailleCouche])
		liens = append(liens, synthLien{r, 1, i*mwsyTailleStyle + mwsyOffRegionsS}, synthLien{c, r, mwsyOffCouches})
	}
	return synthTagHimap(blocs, liens...)
}

// synthPaletteMwpl builds a mwpl whose one entry names `couche` on swatch `ech`, color `couleur`.
func synthPaletteMwpl(couche, ech, couleur uint32) []byte {
	root := make([]byte, 0x28)
	lePalette.PutUint32(root[mwplOffSwatches+tagBlockCountOffset:], 1)
	e := make([]byte, mwplTailleSwatch)
	lePalette.PutUint32(e, couche)
	lePalette.PutUint32(e[mwplOffSwatch:], ech)
	lePalette.PutUint32(e[mwplOffCouleur:], couleur)
	return synthTagHimap([][]byte{root, e}, synthLien{1, 0, mwplOffSwatches})
}

// synthSwatch builds a mwsw with gradient map `degrade` and one variant `couleur` of flat color c.
func synthSwatch(degrade, couleur uint32, c [3]float32) []byte {
	root := make([]byte, 0xA8)
	lePalette.PutUint32(root[mwswOffDegrade:], degrade)
	lePalette.PutUint32(root[mwswOffVariants+tagBlockCountOffset:], 1)
	v := make([]byte, mwswTailleVar)
	lePalette.PutUint32(v, couleur)
	for _, o := range []int{mwswOffHaut, mwswOffMilieu, mwswOffBas} {
		for i := range 3 {
			lePalette.PutUint32(v[o+4*i:], math.Float32bits(c[i]))
		}
	}
	return synthTagHimap([][]byte{root, v}, synthLien{1, 0, mwswOffVariants})
}

// synthMateriauStyle builds a `mat ` whose style_info names stylelist `sid`, region `region`,
// base intention `intention`, one zone.
func synthMateriauStyle(sid, region, intention uint32) []byte {
	root := make([]byte, 0x88)
	lePalette.PutUint32(root[styleOffRef+tagBlockCountOffset:], 1)
	si := make([]byte, styleTaille)
	lePalette.PutUint32(si[styleOffStyle:], sid)
	lePalette.PutUint32(si[styleOffRegion:], region)
	lePalette.PutUint32(si[styleOffIntention:], intention)
	return synthTagHimap([][]byte{root, si}, synthLien{1, 0, styleOffRef})
}

// lecteurSynth reads made-up style tags by id, as lecteurStyles does.
func lecteurSynth(tags map[uint32][]byte) LecteurStyles {
	return func(id uint32) (tagInfo, bool) {
		for _, ti := range tagCandidates(tags[id]) {
			if _, _, err := ti.rootBlockRefs(); err == nil {
				return ti, true
			}
		}
		return tagInfo{}, false
	}
}

// TestRangStyle: the style asked by name first, else « default », else the first.
func TestRangStyle(t *testing.T) {
	b := make([]byte, 3*mwsyTailleStyle)
	for i, n := range []uint32{0x11, styleDefaut, 0x33} {
		lePalette.PutUint32(b[i*mwsyTailleStyle:], n)
	}
	for _, c := range []struct {
		nom   uint32
		rang  int
		nomme bool
	}{{0x33, 2, true}, {0x11, 0, true}, {0x99, 1, false}, {0, 1, false}} {
		if r, n := rangStyle(b, 0, 3, c.nom); r != c.rang || n != c.nomme {
			t.Errorf("nom %#x: rang %d nomme %v, want %d %v", c.nom, r, n, c.rang, c.nomme)
		}
	}
	sansDefaut := b[:mwsyTailleStyle] // one style, no « default »
	if r, n := rangStyle(sansDefaut, 0, 1, 0x99); r != 0 || n {
		t.Errorf("without default: rang %d nomme %v, want the first", r, n)
	}
}

// TestStyleDePalette: a `rtmp` gives its materials the style named at +0x24 of its root; 0 is none.
func TestStyleDePalette(t *testing.T) {
	for _, nom := range []uint32{0x84980c94, 0} {
		root := make([]byte, 0x30)
		lePalette.PutUint32(root[0x10+tagBlockCountOffset:], 2)
		lePalette.PutUint32(root[rtmpOffStyle:], nom)
		mats := make([]byte, 2*refMateriauStride)
		lePalette.PutUint32(mats[refOffGlobalID:], 0xA1)
		lePalette.PutUint32(mats[refMateriauStride+refOffGlobalID:], 0xA2)
		tag := synthTagHimap([][]byte{root, mats}, synthLien{1, 0, 0x10})
		if got := styleDePalette(tag); got != nom {
			t.Errorf("style %#x, want %#x", got, nom)
		}
		if l := listeMateriauxPalette(tag, func(uint32) bool { return true }); len(l) != 2 || l[0] != 0xA1 || l[1] != 0xA2 {
			t.Errorf("materials %x", l)
		}
	}
}

// TestZonesNommees: a layered material whose stylelist names no « default » draws its first style
// (orange here, Solitude's case) on its own; in the style its palette names it draws that style
// (grey); a style its stylelist does not carry gives nil (the material keeps its own).
func TestZonesNommees(t *testing.T) {
	const (
		sid, palA, palB, echA, echB = 0x51, 0x52, 0x53, 0x54, 0x55
		region, couche, couleur     = 0x61, 0x62, 0x63
		styleA, styleB              = 0x71, 0x72
	)
	orange, gris := [3]float32{0.70, 0.30, 0.02}, [3]float32{0.46, 0.45, 0.46}
	tags := map[uint32][]byte{
		sid:  synthStyleList([]uint32{styleA, styleB}, []uint32{palA, palB}, region, couche),
		palA: synthPaletteMwpl(couche, echA, couleur),
		palB: synthPaletteMwpl(couche, echB, couleur),
		echA: synthSwatch(0x81, couleur, orange),
		echB: synthSwatch(0x82, couleur, gris),
	}
	styles := lecteurSynth(tags)
	mat := synthMateriauStyle(sid, region, couche)
	var ti tagInfo
	for _, c := range tagCandidates(mat) {
		if _, _, err := c.rootBlockRefs(); err == nil {
			ti = c
			break
		}
	}
	rb, _ := ti.rootBlockIndex()
	rAbs, _ := ti.blockAbs(rb)
	offs, targets, _ := ti.rootBlockRefs()
	abs, size, params := blocsStyle(ti, offs, targets)
	c, _, zs := couchesStyle(ti, rAbs, abs, size, styles, params)
	if c == nil || zs == nil || len(c.Couches) != 1 || c.Couches[0].Bitmap != 0x81 || !procheRGB(c.Couches[0].Milieu, orange) {
		t.Fatalf("own style: %+v, want the first style's orange swatch", c)
	}
	p := zonesNommees(mat, styles, styleB)
	if p == nil {
		t.Fatal("palette style carried by the stylelist: nil")
	}
	if k := p.couches(nil); k == nil || k.Couches[0].Bitmap != 0x82 || !procheRGB(k.Couches[0].Milieu, gris) {
		t.Errorf("palette style: %+v, want the grey swatch", k)
	}
	if zonesNommees(mat, styles, 0x99) != nil {
		t.Error("a style the stylelist does not carry gives zones")
	}
}

// TestZonesPalettePoses: a placement whose palette names a style its layered source carries draws
// that style's zones (under its Forge style when it has one); a source without them, and a
// placement without a palette style, draw their source.
func TestZonesPalettePoses(t *testing.T) {
	const style uint32 = 0x84980c94
	orange := &Couche{Bitmap: 0x81, Milieu: [3]float32{0.7, 0.3, 0.02}, Transfo: transfoNeutre}
	gris := &Couche{Bitmap: 0x82, Milieu: [3]float32{0.46, 0.45, 0.46}, Transfo: transfoNeutre}
	rouge := &Couche{Bitmap: 0x83, Milieu: [3]float32{1, 0, 0}, Transfo: transfoNeutre}
	propres := &ZonesStyle{zones: []zoneStyle{{0, orange, poidsAucun}, {1, orange, poidsMasque0R}}, params: parametresStyle{masque0: 0x90}}
	palette := &ZonesStyle{zones: []zoneStyle{{0, gris, poidsAucun}, {1, gris, poidsMasque0R}}, params: parametresStyle{masque0: 0x90}}
	geo := GroupeMaillage{Indices: map[uint32][]uint32{1: {0, 1, 2}, 2: {0, 1, 2}}}
	pv := &PosesVariante{Geometries: []GeometrieVariante{{Maillage: geo}}}
	mats := []uint32{4, 5}
	idForge := int32(9)
	pv.Poses = []PoseVariante{
		{Geometrie: 0, Materiaux: mats, StylePalette: style},
		{Geometrie: 0, Materiaux: mats},
		{Geometrie: 0, Materiaux: mats, StylePalette: style, Style: &idForge},
	}
	pv.zonesPalette = map[cleZonesPalette]*ZonesStyle{{4, style}: palette}
	m := MaillageMonde{
		Poses: pv,
		Materiaux: map[uint32]Materiau{
			4: {Zones: propres, Couches: propres.couches(nil)},
			5: {Couches: &Couches{Couches: []Couche{{Bitmap: 12}}}},
		},
		TexturesCouches: map[uint32]Texture{0x81: {}, 12: {}},
		stylesForge:     map[int32]*StyleForge{idForge: {Zones: [4]*Couche{nil, rouge}}},
	}
	m.appliqueTeintes()
	enPalette := pv.materiauDe(pv.Poses[0], 1)
	if enPalette == 4 {
		t.Fatal("the source in its palette's style draws as its own style")
	}
	if c := m.teintesForge[enPalette].couches; c == nil || len(c.Couches) != 2 || c.Couches[0].Bitmap != 0x82 || c.Couches[1].Bitmap != 0x82 {
		t.Errorf("palette layers: %+v, want the grey swatch on both zones", c)
	}
	if pv.materiauDe(pv.Poses[0], 2) != 5 || pv.materiauDe(pv.Poses[1], 1) != 4 {
		t.Error("a source without palette zones, or a placement without a palette style, is repainted")
	}
	styleEtPalette := pv.materiauDe(pv.Poses[2], 1)
	c := m.teintesForge[styleEtPalette].couches
	if styleEtPalette == 4 || styleEtPalette == enPalette || c == nil || c.Couches[0].Bitmap != 0x82 || c.Couches[1].Bitmap != 0x83 {
		t.Errorf("Forge style over the palette's: %+v, want grey then the style's red", c)
	}
}
