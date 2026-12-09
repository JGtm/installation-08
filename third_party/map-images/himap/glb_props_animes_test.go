package himap

// LOCAL-CHANGE (infinite-library): tests of props_animes.go and glb_props_animes.go, without game
// files.

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"testing"
)

// posesAnimees : une geometrie d'un triangle a peau, deux objets qui posent chacun le dispositif
// (pieces de kit, placement dessine et `ombre` pour le premier) et un placement statique de la
// meme geometrie.
func posesAnimees() *PosesVariante {
	geo := GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 0, 1}, Indices: map[uint32][]uint32{1: {0, 1, 2}}}
	inf := []Influences{{Poids: [OsParSommet]float32{1}}, {Poids: [OsParSommet]float32{1}}, {Os: [OsParSommet]uint16{1}, Poids: [OsParSommet]float32{1}}}
	id := Instance{Scale: [3]float64{1, 1, 1}, Forward: [3]float64{1, 0, 0}, Left: [3]float64{0, 1, 0}, Up: [3]float64{0, 0, 1}}
	loin := id
	loin.Position = [3]float64{10, 0, 0}
	l1, l2 := id, id
	l1.Position, l2.Position = [3]float64{0, 0, 2}, [3]float64{0, 1, 0}
	fill := clipDeDeux()
	fill.Animation.Rang = 3
	ma := &ModeleAnime{
		Sorte: "rack", Mach: 0x600ee7cb, Graphe: 0x8542a522, Modele: 0x630f65b3,
		Noeuds: squeletteDeDeux(), Noms: []string{"b_pedestal", "noeud_03e84948"},
		Clips: []ClipGLB{
			{Nom: "open", Clip: clipDeDeux(), Extras: map[string]any{"clip": "open"}},
			{Nom: "fill", Clip: fill, Extras: map[string]any{"clip": "fill"}},
		},
		Marqueur: &MarqueurProp{Nom: MarqueurArmeProp, Noeud: 1, Translation: [3]float64{0.1, 0.2, 0.3}, Rotation: [4]float64{0, 0, 0, 1}},
	}
	return &PosesVariante{
		Geometries: []GeometrieVariante{{Maillage: geo, Influences: inf}, {Maillage: geo, Ombre: true, Influences: inf}},
		Animes:     []*ModeleAnime{ma},
		Poses: []PoseVariante{
			{Objet: 3, Geometrie: 0, Parent: id, Locale: &l1, Materiaux: []uint32{4}, Anime: 1},
			{Objet: 3, Geometrie: 1, Parent: id, Locale: &l1, Materiaux: []uint32{4}, Anime: 1},
			{Objet: 7, Geometrie: 0, Parent: loin, Locale: &l2, Materiaux: []uint32{4}, Anime: 1},
			{Objet: 9, Geometrie: 0, Parent: loin, Materiaux: []uint32{4}},
		},
	}
}

// TestPropsAnimesGLB : un prop par objet, nomme et decrit, sous le noeud de son objet ; ses os, sa
// peau, ses maillages a peau ; une animation par prop et par clip, nommee, sur ses os ; les donnees
// des clips et les matrices inverses ecrites une fois pour les deux props ; le placement statique
// garde ses propres sommets, sans peau.
func TestPropsAnimesGLB(t *testing.T) {
	pv := posesAnimees()
	if n := pv.PropsAnimes(); n["rack"] != 2 || len(n) != 1 {
		t.Fatalf("PropsAnimes %v", n)
	}
	doc := &gltfDoc{Scenes: []gltfScene{{}}}
	bin := &tamponGLB{}
	ajoutePosesVariante(doc, bin, pv, func(id uint32) int { return int(id) })
	var buf bytes.Buffer
	if err := termineGLB(&buf, doc, bin, racinesGLB(doc.Nodes)); err != nil {
		t.Fatal(err)
	}
	lu, _ := litGLB(t, buf.Bytes())
	props := map[string]int{}
	for i, n := range lu.Nodes {
		if n.Extras[CleProp] != nil {
			props[n.Name] = i
		}
	}
	if len(props) != 2 || len(lu.Skins) != 2 || len(lu.Animations) != 4 {
		t.Fatalf("props %v, %d skins, %d animations", props, len(lu.Skins), len(lu.Animations))
	}
	verifieProp(t, lu, props["rack@3"], 3, 3)
	verifieProp(t, lu, props["rack@7"], 7, 2)
	if lu.Skins[0].InverseBindMatrices != lu.Skins[1].InverseBindMatrices {
		t.Errorf("matrices inverses ecrites deux fois : %+v", lu.Skins)
	}
	parNom := map[string]gltfAnimation{}
	for _, a := range lu.Animations {
		parNom[a.Name] = a
	}
	a3, a7 := parNom["rack:open@3"], parNom["rack:open@7"]
	if len(a3.Samplers) == 0 || len(a3.Samplers) != len(a7.Samplers) {
		t.Fatalf("animations %v", parNom)
	}
	for k := range a3.Samplers {
		if a3.Samplers[k] != a7.Samplers[k] || a3.Channels[k].Target.Node == a7.Channels[k].Target.Node {
			t.Fatalf("canal %d : %+v / %+v, %+v / %+v (memes donnees, os differents)", k, a3.Samplers[k], a7.Samplers[k], a3.Channels[k], a7.Channels[k])
		}
	}
	for k, c := range a3.Channels {
		if j := lu.Skins[0].Joints; c.Target.Node != j[0] && c.Target.Node != j[1] {
			t.Fatalf("canal %d de rack:open@3 vise le noeud %d, hors des os %v", k, c.Target.Node, j)
		}
	}
	ex, _ := a3.Extras[CleProp].(map[string]any)
	if ex["kind"] != "rack" || ex["clip"] != "open" || ex["object"] != float64(3) || ex["node"] != "rack@3" || a3.Extras[CleAnimationGLB] == nil {
		t.Errorf("extras de rack:open@3 %+v", a3.Extras)
	}
	statique := -1
	for _, n := range lu.Nodes {
		if n.Mesh != nil && n.Skin == nil {
			statique = *n.Mesh
		}
	}
	if statique < 0 {
		t.Fatal("placement statique sans noeud")
	}
	if _, peau := lu.Meshes[statique].Primitives[0].Attributes["JOINTS_0"]; peau {
		t.Error("le placement statique porte des influences")
	}
}

// verifieProp controle le prop au noeud i : ses extras, ses enfants (racine du squelette et
// `meshes` maillages a peau, plus la racine), et qu'il est l'enfant du noeud de son objet.
func verifieProp(t *testing.T, doc gltfDoc, i, objet, enfants int) {
	t.Helper()
	n := doc.Nodes[i]
	ex, _ := n.Extras[CleProp].(map[string]any)
	anims, _ := ex["animations"].(map[string]any)
	marq, _ := ex["weaponMarker"].(map[string]any)
	if ex["kind"] != "rack" || ex["object"] != float64(objet) || ex["mach"] != "600ee7cb" || ex["graph"] != "8542a522" ||
		ex["renderModel"] != "630f65b3" || len(anims) != 2 || anims["open"] == nil {
		t.Fatalf("extras du prop %d : %+v", i, ex)
	}
	if marq["joint"] != "noeud_03e84948" || marq["marker"] != "630cde8c" || marq["jointIndex"] != float64(1) {
		t.Errorf("marqueur %+v", marq)
	}
	if tr, _ := marq["translation"].([]any); len(tr) != 3 || tr[1] != 0.3 || tr[2] != -0.2 {
		t.Errorf("translation du marqueur %v (axes glTF)", marq["translation"])
	}
	if n.Matrix == nil || len(n.Children) != enfants {
		t.Fatalf("prop %d : %+v", i, n)
	}
	parent := false
	for _, p := range doc.Nodes {
		for _, c := range p.Children {
			parent = parent || (c == i && p.Matrix != nil && p.Extras == nil)
		}
	}
	if !parent {
		t.Errorf("prop %d sans noeud d'objet", i)
	}
	peaux := 0
	for _, c := range n.Children {
		m := doc.Nodes[c]
		if m.Skin == nil {
			continue
		}
		peaux++
		if prim := doc.Meshes[*m.Mesh].Primitives[0]; prim.Attributes["JOINTS_0"] == 0 || prim.Attributes["WEIGHTS_0"] == 0 {
			t.Errorf("maillage a peau sans influences : %+v", prim)
		}
	}
	if peaux != enfants-1 {
		t.Errorf("prop %d : %d maillages a peau sur %d enfants", i, peaux, enfants)
	}
}

// TestPropsAnimesPublientLesNormales (LOCAL-CHANGE (infinite-theater-3d)): an animated device's
// meshes are the shared variant geometry (geometrieLocale reads MeshAvecNormales), so when it
// carries the game's normals the skinned prop writes a NORMAL attribute too, in glTF axes.
func TestPropsAnimesPublientLesNormales(t *testing.T) {
	pv := posesAnimees()
	nrm := []float32{0, 0, 1, 0, 0, 1, 0, 0, 1}
	pv.Geometries[0].Maillage.Normales = append([]float32(nil), nrm...)
	pv.Geometries[1].Maillage.Normales = append([]float32(nil), nrm...)
	doc := &gltfDoc{Scenes: []gltfScene{{}}}
	bin := &tamponGLB{}
	ajoutePosesVariante(doc, bin, pv, func(id uint32) int { return int(id) })
	// Every skinned mesh (the device's `structure` and `ombre` placements) must name a NORMAL.
	peaux := 0
	for _, n := range doc.Nodes {
		if n.Skin == nil || n.Mesh == nil {
			continue
		}
		peaux++
		nrm, ok := doc.Meshes[*n.Mesh].Primitives[0].Attributes["NORMAL"]
		if !ok {
			t.Fatalf("skinned mesh %q carries no NORMAL: %+v", doc.Nodes[*n.Mesh].Name, doc.Meshes[*n.Mesh].Primitives[0].Attributes)
		}
		if a := doc.Accessors[nrm]; a.Count != 3 || a.Type != "VEC3" {
			t.Fatalf("NORMAL accessor %+v", a)
		}
	}
	if peaux != 3 {
		t.Fatalf("%d skinned meshes, want 3 (two placements of object 3, one of object 7)", peaux)
	}
	// The normal is written in glTF axes: Halo z up is glTF y up.
	var buf bytes.Buffer
	if err := termineGLB(&buf, doc, bin, racinesGLB(doc.Nodes)); err != nil {
		t.Fatal(err)
	}
	lu, data := litGLB(t, buf.Bytes())
	for _, n := range lu.Nodes {
		if n.Skin == nil || n.Mesh == nil {
			continue
		}
		acc, ok := lu.Meshes[*n.Mesh].Primitives[0].Attributes["NORMAL"]
		if !ok {
			continue
		}
		a := lu.Accessors[acc]
		v := lu.BufferViews[a.BufferView]
		var got [3]float32
		if err := binary.Read(bytes.NewReader(data[v.ByteOffset:v.ByteOffset+12]), binary.LittleEndian, &got); err != nil {
			t.Fatal(err)
		}
		if got != [3]float32{0, 1, 0} {
			t.Fatalf("NORMAL %v, want Halo z up written as glTF y up", got)
		}
	}
}

// LOCAL-CHANGE (onyx): the Library's TestPropsAnimesLeger is left out; this tree has no light
// export (ajoutePoses / ecrivainPoses).

// TestRangsDesNoeuds : les pistes d'un graphe aux os dans un autre ordre se posent sur les noeuds
// par nom ; un noeud absent du graphe, ou au parent different, est refuse.
func TestRangsDesNoeuds(t *testing.T) {
	noeuds := squeletteDeDeux()
	os := []OsGraphe{{Nom: 2, Parent: 1}, {Nom: 1, Parent: -1}}
	rangs, err := rangsDesNoeuds(os, noeuds)
	if err != nil || rangs[0] != 1 || rangs[1] != 0 {
		t.Fatalf("rangs %v, %v", rangs, err)
	}
	c := &ClipAnimation{Images: 1, Os: []PisteOs{{Echelles: []float64{2}}, {Echelles: []float64{3}}}}
	if p := pistesDesNoeuds(c, rangs); p.Os[0].Echelles[0] != 3 || p.Os[1].Echelles[0] != 2 || c.Os[0].Echelles[0] != 2 {
		t.Fatalf("pistes %+v", p.Os)
	}
	if _, err := rangsDesNoeuds([]OsGraphe{{Nom: 1, Parent: -1}}, noeuds); err == nil {
		t.Error("noeud absent accepte")
	}
	if _, err := rangsDesNoeuds([]OsGraphe{{Nom: 1, Parent: -1}, {Nom: 2, Parent: -1}}, noeuds); err == nil {
		t.Error("parent different accepte")
	}
}

// TestDonneesAnimationPartagees : deux animations des memes donnees lisent les memes accesseurs,
// sur leurs propres os, avec leurs extras.
func TestDonneesAnimationPartagees(t *testing.T) {
	doc := &gltfDoc{}
	d, err := ecritDonneesAnimation(doc, &tamponGLB{}, ClipGLB{Nom: "open", Clip: clipDeDeux()})
	if err != nil {
		t.Fatal(err)
	}
	acc := len(doc.Accessors)
	a, b := d.animation("a", 10, map[string]any{"x": 1}), d.animation("b", 20, nil)
	if len(doc.Accessors) != acc || a.Channels[0].Target.Node+10 != b.Channels[0].Target.Node || a.Samplers[0] != b.Samplers[0] {
		t.Fatalf("a %+v, b %+v", a, b)
	}
	js, _ := json.Marshal(a.Extras)
	if a.Extras["x"] != 1 || b.Extras["x"] != nil || a.Extras[CleAnimationGLB] == nil {
		t.Fatalf("extras %s / %+v", js, b.Extras)
	}
}

// TestPoseDeReposSansPiste : un clip sans aucune piste devient la pose de repos de chaque noeud
// (une cle), qui s'ecrit ; un clip qui a une piste reste tel quel.
func TestPoseDeReposSansPiste(t *testing.T) {
	noeuds := squeletteDeDeux()
	vide := &ClipAnimation{Images: 1, Os: make([]PisteOs, 2)}
	if _, err := ecritDonneesAnimation(&gltfDoc{}, &tamponGLB{}, ClipGLB{Nom: "idle", Clip: vide}); err == nil {
		t.Fatal("un clip sans piste s'ecrit")
	}
	c := poseDeReposSansPiste(vide, noeuds)
	if c == vide || c.Os[1].Translations[0] != noeuds[1].Pos || c.Os[0].Rotations[0] != noeuds[0].Quat || c.Os[1].Echelles[0] != 1 || len(vide.Os[0].Rotations) != 0 {
		t.Fatalf("pose de repos %+v", c.Os)
	}
	if _, err := ecritDonneesAnimation(&gltfDoc{}, &tamponGLB{}, ClipGLB{Nom: "idle", Clip: c}); err != nil {
		t.Fatal(err)
	}
	if p := clipDeDeux(); poseDeReposSansPiste(p, noeuds) != p {
		t.Error("un clip a pistes est remplace")
	}
}
