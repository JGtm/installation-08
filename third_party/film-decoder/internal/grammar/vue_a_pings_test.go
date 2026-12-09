package grammar

// vue_a_pings_test.go — LE MESSAGE `PlayerCalloutRequest` (genre 120) DE LA VUE A ET SA CAPTURE
// (vue_a_pings.go, pings.go). MEME PATRON QUE vue_a_detonations_test.go.

import (
	"math"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
	"github.com/JGtm/halo-infinite-film-decoder/internal/profile"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// ecrireUnPing ecrit un message `PlayerCalloutRequest` : continuation, genre, les trois references
// de message (domaines 8, 8, 7 ; -1 = absente), puis la charge : R(5), une position de niveau
// 0x10 a porte posee (table DEFAUT du build, aux largeurs `larg`), puis les deux listes comptees
// (`list1` en categorie 1 avec sonde fermee, `list2` en categorie 0).
func (w *bitWriter) ecrireUnPing(ref0, ref1, ref2 int, r5 uint64, larg [3]uint, list1, list2 []uint64) {
	w.bit(1)
	w.bits(uint64(GenreAppelDeJoueur), LargeurGenreVueA)
	domaines := [3]int{8, 8, 7}
	for i, ref := range [3]int{ref0, ref1, ref2} {
		if ref < 0 {
			w.bit(0)
			continue
		}
		w.bit(1)
		w.bits(uint64(ref), int(varWidthBits(domaines[i])))
		w.bits(uint64(i+1), 2) // generation, distincte par reference pour le test
	}
	w.bits(r5, 5)
	w.ecrirePositionDeNiveau(true, 0, larg) // porte posee : table DEFAUT du build
	categories := [2]int{varWidthProbeCategory, 0}
	for i, liste := range [2][]uint64{list1, list2} {
		categorie := categories[i]
		w.bits(uint64(len(liste)), 4)
		for _, v := range liste {
			if categorie == varWidthProbeCategory {
				w.bit(0) // sonde fermee : categorie 1 reste a 13 bits
			}
			w.bits(v, int(varWidthBits(categorie)))
			w.bits(uint64(len(liste)), 2) // queue de generation, sans rapport avec le test
		}
	}
}

// TestLaVueARangeLesPings : un `PlayerCalloutRequest` (genre 120) nommant deux de ses trois
// references de message, un R(5), une position (porte posee) et ses deux listes comptees se lit
// jusqu a son terminateur, et la vue A range le message avec chaque champ TEL QUE LU — exactement
// les bits qu avant ce lot [chargeAppelDeJoueur] consommait puis jetait. Ce test ne tranche RIEN
// sur le role des trois references ou des deux listes (voir lecture.MessagePlayerCallout) :
// il verifie seulement que la forme lue survit, dans l ordre du message.
// MUTATIONS — un domaine de reference change (8/8/7 -> une autre categorie), la porte de position
// inversee, le niveau 0x10 lu a un autre niveau, les categories des deux listes inversees : ROUGE.
func TestLaVueARangeLesPings(t *testing.T) {
	larg := profile.LargeursAxeParDefautDuBuild(niveauPosition)
	var w bitWriter
	w.bit(1) // bit de configuration
	w.ecrireUnPing(7, -1, 3, 9, larg, []uint64{11}, nil)
	w.bit(0) // terminateur
	w.bits(0, 16)
	a := lireSous(w.buf, grammaireRecente())
	if !a.Porte || len(a.Pings) != 1 {
		t.Fatalf("vue A : portee %v, %d ping(s), attendu portee et 1", a.Porte, len(a.Pings))
	}
	p := a.Pings[0]
	if p.R5 != 9 {
		t.Errorf("R5 = %d, attendu 9", p.R5)
	}
	if p.Drapeaux&lecture.CalloutRef0 == 0 || p.Ref[0] != 7 || p.RefGen[0] != 1 {
		t.Errorf("ref0 lue %+v, attendu presente, index 7, generation 1", p)
	}
	if p.Drapeaux&lecture.CalloutRef1 != 0 {
		t.Errorf("ref1 publiee presente, attendu absente : %+v", p)
	}
	if p.Drapeaux&lecture.CalloutRef2 == 0 || p.Ref[2] != 3 || p.RefGen[2] != 3 {
		t.Errorf("ref2 lue %+v, attendu presente, index 3, generation 3", p)
	}
	if p.Drapeaux&lecture.CalloutPositionLue == 0 {
		t.Fatalf("position non lue : %+v", p)
	}
	want := DequantBipedAxis(0, 0, profile.I0Layout{AxisW: larg}, profile.QuantRangeParDefautDuBuild())
	if math.Abs(float64(p.X-want)) > 1e-6 || math.Abs(float64(p.Y-want)) > 1e-6 || math.Abs(float64(p.Z-want)) > 1e-6 {
		t.Errorf("position dequantifiee %+v, attendu %.4f sur les trois axes (quantum 0)", p, want)
	}
	if len(p.List1) != 1 || p.List1[0].Index != 11 {
		t.Errorf("liste 1 = %+v, attendu une entree d index 11", p.List1)
	}
	if len(p.List2) != 0 {
		t.Errorf("liste 2 = %+v, attendu vide", p.List2)
	}
	if p.Debut != 1 {
		t.Errorf("debut = %d, attendu 1 (la continuation qui l annonce)", p.Debut)
	}
}

// TestLeCanalDesPingsPubliePingsSansSeuil : le canal publie CHAQUE message lu, qu il porte ou non
// chacune de ses trois references, sa position, ou l une de ses deux listes — c est l appelant
// (replay/document_pings.go) qui decide de ce qu il fait d un ping incomplet, jamais le canal en
// silence. MUTATION — un ping sans aucune des trois references ecarte du resultat, ou une liste
// non traduite TELLE QUE LUE en types.CalloutRef : ROUGE.
func TestLeCanalDesPingsPublieSansSeuil(t *testing.T) {
	c := &canalDesPings{}
	pq := &lecture.Paquet{TS: 4000}
	pq.VueA.Pings = []lecture.MessagePlayerCallout{
		{
			R5: 5, X: 1, Y: 2, Z: 3,
			Ref: [3]uint16{7, 8, 9}, RefGen: [3]uint8{1, 2, 3},
			Drapeaux: lecture.CalloutRef0 | lecture.CalloutRef2 | lecture.CalloutPositionLue,
			List1:    []lecture.CalloutRef{{Index: 11, Gen: 1}},
		},
		{}, // aucune reference, aucune position, aucune liste
	}
	c.Tete(pq)
	if c.st.Read != 2 || c.st.WithPosition != 1 || c.st.WithRef0 != 1 || c.st.WithRef1 != 0 || c.st.WithRef2 != 1 {
		t.Fatalf("stats %+v, attendu 2 lus, 1 position, ref0 et ref2 presentes, ref1 absente", c.st)
	}
	if len(c.out) != 2 {
		t.Fatalf("%d pings publies, attendu 2 (lecture seule, sans seuil)", len(c.out))
	}
	p0 := c.out[0]
	if p0.TimestampUS != 4000 || p0.R5 != 5 || !p0.HasPosition || p0.X != 1 || p0.Y != 2 || p0.Z != 3 {
		t.Errorf("ping 0 = %+v", p0)
	}
	if !p0.HasRef0 || p0.Ref0 != (types.LifeKey{Slot: 7, Gen: 1}) {
		t.Errorf("ref0 = %+v, attendu present, slot 7 generation 1", p0.Ref0)
	}
	if p0.HasRef1 {
		t.Errorf("ref1 publiee presente, attendu absente : %+v", p0)
	}
	if !p0.HasRef2 || p0.Ref2 != (types.LifeKey{Slot: 9, Gen: 3}) {
		t.Errorf("ref2 = %+v, attendu present, slot 9 generation 3", p0.Ref2)
	}
	if len(p0.List1) != 1 || p0.List1[0] != (types.CalloutRef{Index: 11, Gen: 1}) {
		t.Errorf("liste 1 = %+v, attendu une entree {11, 1}", p0.List1)
	}
	if len(p0.List2) != 0 {
		t.Errorf("liste 2 = %+v, attendu vide", p0.List2)
	}
	p1 := c.out[1]
	if p1.HasRef0 || p1.HasRef1 || p1.HasRef2 || p1.HasPosition || len(p1.List1) != 0 || len(p1.List2) != 0 {
		t.Errorf("ping sans aucun champ publie avec l un d eux : %+v", p1)
	}
}
