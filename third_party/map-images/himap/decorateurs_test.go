package himap

// LOCAL-CHANGE (infinite-theater-3d): tests of the terrain decorators (decorateurs*.go,
// glb_decorateurs.go) and their foliage material.

import (
	"encoding/binary"
	"math"
	"testing"
)

// TestSurfaceDecorateur reads the grass clump shader: no color map, a gradient indexed by the
// control map's alpha (ControleTouffe, couches_touffe.go), its roughness the red through the wsb
// remaps (Live Fire 675a9576's values at bd7bb1c4's offsets); without its gradient colors
// declared, the shader has no surface.
func TestSurfaceDecorateur(t *testing.T) {
	c := make([]byte, 352)
	pose := func(o int, v ...float32) {
		for i, f := range v {
			binary.LittleEndian.PutUint32(c[o+4*i:], math.Float32bits(f))
		}
	}
	pose(32, 0.15, 0.16, 0.01)
	pose(48, 0.11, 0.12, 0.05)
	pose(64, 0.03, 0.07, 0.004)
	pose(148, 0.25)                     // metallic_black
	pose(328, 0.2, 0.6, 0.4, 0.6, 1, 6) // wsb near white, black, far white, black, distances
	params := ParametresShader{0x255bb2ea: 112, 0xd014dac9: 76, 0x060b3ab4: 32, 0xc09a725d: 48, 0x40853e37: 64}
	pp := postprocessLu{textures: map[int]uint32{76: 0xA1, 112: 0xC1}, transfos: map[int]int{76: -1, 112: -1}, constantes: c}
	got := couchesParNoms(params, pp)
	if got == nil || len(got.Couches) != 1 {
		t.Fatalf("surface %+v", got)
	}
	k := got.Couches[0]
	if k.Sorte != CoucheDegrade || k.Bitmap != 0xC1 || k.Controle != 0xC1 || !k.ControleTouffe || k.IndiceRouge {
		t.Fatalf("couche %+v", k)
	}
	if k.Haut != [3]float32{0.15, 0.16, 0.01} || k.Milieu != [3]float32{0.11, 0.12, 0.05} || k.Bas != [3]float32{0.03, 0.07, 0.004} {
		t.Fatalf("degrade %+v", k)
	}
	// No remap declared: the raw red, metal 0.
	if k.Matiere == nil || *k.Matiere != (MatiereCouche{Blanc: 1, Noir: 0}) || got.RugositeDistance != nil {
		t.Fatalf("matiere %+v distance %+v", k.Matiere, got.RugositeDistance)
	}
	params[nomMetalTouffeNoir] = 148
	for i, nom := range []uint32{nomRugositeProcheBlanc, nomRugositeProcheNoir, nomRugositeLoinBlanc, nomRugositeLoinNoir, nomDistanceRugositeProche, nomDistanceRugositeLoin} {
		params[nom] = 328 + 4*i
	}
	got = couchesParNoms(params, pp)
	near := float32(0.2) + 0.6
	if m := got.Couches[0].Matiere; m == nil || m.Blanc != near || m.Noir != 0.6 || m.Metal != 0.25 {
		t.Fatalf("matiere %+v", m)
	}
	if r := got.RugositeDistance; r == nil || *r != (RugositeDistance{LoinBlanc: float32(0.4) + 0.6, LoinNoir: 0.6, Proche: 1, Loin: 6}) {
		t.Fatalf("distance %+v", r)
	}
	delete(params, 0x060b3ab4)
	if got := couchesParNoms(params, pp); got != nil {
		t.Fatalf("sans couleurs declarees : %+v", got)
	}
}

// TestSurfaceTouffeCouleur: a clump with its own color map (the `surface_*` form on the clump
// control, program 0675b7e2) reads that control as a clump's when its shader declares the
// thickness remap: roughness from the red through roughnessRemap_white / _black, no metal. A
// surface shader without it keeps the plain control.
func TestSurfaceTouffeCouleur(t *testing.T) {
	c := make([]byte, 240)
	binary.LittleEndian.PutUint32(c[228:], math.Float32bits(0.5))
	binary.LittleEndian.PutUint32(c[232:], math.Float32bits(0.3))
	params := ParametresShader{0x9d92f94d: 16, 0x255bb2ea: 80, nomRugositeBlanc: 228, nomRugositeNoir: 232}
	pp := postprocessLu{textures: map[int]uint32{16: 0x100, 80: 0x102}, constantes: c}
	if k := couchesParNoms(params, pp).Couches[0]; k.ControleTouffe || k.Matiere != nil {
		t.Fatalf("surface sans epaisseur : %+v", k)
	}
	params[nomThicknessRemapWhite] = 136
	k := couchesParNoms(params, pp).Couches[0]
	if k.Sorte != CoucheCouleur || !k.ControleTouffe || k.Matiere == nil || *k.Matiere != (MatiereCouche{Blanc: 0.8, Noir: 0.3}) {
		t.Fatalf("touffe couleur : %+v", k)
	}
}

// TestDecoupeDecorateur : the clump shaders cut out by the alpha of their slot-76 map.
func TestDecoupeDecorateur(t *testing.T) {
	for _, s := range []uint32{0xbd7bb1c4, 0xd313108e} {
		d := decoupeDuShader(s, map[int]uint32{76: 0xA1, 112: 0xC1}, nil)
		if d == nil || d.Bitmap != 0xA1 || d.Seuil != seuilDecoupeDefaut {
			t.Fatalf("shader %08x : %+v", s, d)
		}
	}
}

func TestHasardReproductible(t *testing.T) {
	a, b := hasard(42), hasard(42)
	for i := 0; i < 100; i++ {
		x, y := a.suivant(), b.suivant()
		if x != y || x < 0 || x >= 1 {
			t.Fatalf("tirage %d : %v %v", i, x, y)
		}
	}
}

// TestHauteurTuile : bilinear height on a 2x2-cell tile, rows stored from the top.
func TestHauteurTuile(t *testing.T) {
	const res = 2
	h := make([]byte, 2*(res+1)*(res+1))
	// height = x/2 * 65535 on every row
	for row := 0; row <= res; row++ {
		for x := 0; x <= res; x++ {
			binary.LittleEndian.PutUint16(h[2*(row*(res+1)+x):], uint16(x*65535/2))
		}
	}
	tile := tuileTerrain{Hauteurs: h}
	for _, c := range []struct{ gx, gy, want float64 }{{0, 0, 0}, {2, 2, 1}, {1, 0.5, 0.5}, {0.5, 1.7, 0.25}, {-1, 5, 0}} {
		if got := hauteurTuile(tile, res, c.gx, c.gy); math.Abs(got-c.want) > 1e-4 {
			t.Fatalf("(%v, %v) = %v, attendu %v", c.gx, c.gy, got, c.want)
		}
	}
}

// TestAjouteDecorateurs writes a carpet as one instanced node: its transforms in glTF axes.
func TestAjouteDecorateurs(t *testing.T) {
	doc := &gltfDoc{}
	bin := &tamponGLB{}
	g := GroupeMaillage{Sommets: []float32{0, 0, 0, 1, 0, 0, 0, 0, 1}, Normales: []float32{0, 0, 1, 0, 0, 1, 0, 0, 1},
		Indices: map[uint32][]uint32{7: {0, 1, 2}}, Instances: 1}
	tapis := []TapisDecorateur{
		{Nom: "decorHerbe_test_0", Maillage: g, Positions: [][3]float32{{1, 2, 3}, {4, 5, 6}},
			Lacets: []float32{0, math.Pi / 2}, Echelles: []float32{1, 2}},
		{Nom: "vide", Maillage: g},
	}
	ajouteDecorateurs(doc, bin, tapis, func(uint32) int { return 0 })
	if len(doc.Nodes) != 1 || len(doc.ExtUsed) != 1 || doc.ExtUsed[0] != extInstancing {
		t.Fatalf("noeuds %+v ext %v", doc.Nodes, doc.ExtUsed)
	}
	ext, ok := doc.Nodes[0].Extensions[extInstancing].(map[string]any)
	if !ok {
		t.Fatalf("extension %+v", doc.Nodes[0].Extensions)
	}
	attrs := ext["attributes"].(map[string]int)
	lit := func(nom string, n int) []float32 {
		a := doc.Accessors[attrs[nom]]
		if a.Count != 2 {
			t.Fatalf("%s : %d instances", nom, a.Count)
		}
		v := doc.BufferViews[a.BufferView]
		b := bin.aLecture(v.ByteOffset, 2*n*4)
		out := make([]float32, 2*n)
		for i := range out {
			out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
		}
		return out
	}
	if tr := lit("TRANSLATION", 3); tr[3] != 4 || tr[4] != 6 || tr[5] != -5 {
		t.Fatalf("translation %v", tr)
	}
	// A quarter turn about Halo z takes Halo x to Halo y, i.e. glTF x to glTF -z.
	q := lit("ROTATION", 4)[4:]
	x, z := rotateVec(q, [3]float64{1, 0, 0})[0], rotateVec(q, [3]float64{1, 0, 0})[2]
	if math.Abs(x) > 1e-6 || math.Abs(z+1) > 1e-6 {
		t.Fatalf("rotation %v", q)
	}
	if s := lit("SCALE", 3); s[3] != 2 || s[4] != 2 || s[5] != 2 {
		t.Fatalf("echelle %v", s)
	}
}

// rotateVec applies the unit quaternion q (x, y, z, w) to v.
func rotateVec(q []float32, v [3]float64) [3]float64 {
	qx, qy, qz, qw := float64(q[0]), float64(q[1]), float64(q[2]), float64(q[3])
	// t = 2 * cross(q.xyz, v); v' = v + w*t + cross(q.xyz, t)
	tx, ty, tz := 2*(qy*v[2]-qz*v[1]), 2*(qz*v[0]-qx*v[2]), 2*(qx*v[1]-qy*v[0])
	return [3]float64{v[0] + qw*tx + qy*tz - qz*ty, v[1] + qw*ty + qz*tx - qx*tz, v[2] + qw*tz + qx*ty - qy*tx}
}

// TestRepereQuaternion (infinite-library 276b8a40) decodes clump vertex frames read in Live
// Fire's dcrt tags (slot 5, format 16): each normal matches its triangles' face normal, and the
// position's top two bits give the bitangent sign.
func TestRepereQuaternion(t *testing.T) {
	cas := []struct {
		nom    string
		octets [4]byte
		haut   uint32 // the position u32's top two bits
		n      [3]float32
		tg     [4]float32
	}{
		// 9c47695b mesh 0 vertex 0: face normal (-0.234, 0.205, 0.950)
		{"9c47695b/0/0", [4]byte{108, 136, 248, 162}, 3, [3]float32{-0.254, 0.210, 0.944}, [4]float32{-0.806, 0.494, -0.327, 1}},
		// 9c47695b mesh 1 vertex 0: face normal (-0.160, -0.006, 0.987)
		{"9c47695b/1/0", [4]byte{128, 119, 123, 255}, 0, [3]float32{-0.133, -0.003, 0.991}, [4]float32{0.989, -0.071, 0.132, -1}},
		// 9593ccdc mesh 0 vertex 0: face normal (0.529, -0.846, -0.071)
		{"9593ccdc/0/0", [4]byte{218, 152, 152, 211}, 1, [3]float32{0.521, -0.850, -0.074}, [4]float32{0.853, 0.521, 0.021, -1}},
		// 9593ccdc mesh 1 vertex 3: face normal (-0.504, -0.855, -0.123)
		{"9593ccdc/1/3", [4]byte{220, 105, 104, 208}, 2, [3]float32{-0.495, -0.860, -0.126}, [4]float32{0.868, -0.494, -0.045, 1}},
		// w = 1, x = y = z at their nearest to 0 (1/255): the identity frame to the quantum
		{"identite", [4]byte{128, 128, 128, 255}, 3, [3]float32{0.008, -0.008, 1}, [4]float32{1, 0.008, -0.008, 1}},
	}
	for _, c := range cas {
		q := binary.LittleEndian.Uint32(c.octets[:])
		pos := c.haut<<30 | 0x12345
		n, tg := repereQuaternion(q, pos)
		for i := 0; i < 3; i++ {
			if math.Abs(float64(n[i]-c.n[i])) > 1e-2 || math.Abs(float64(tg[i]-c.tg[i])) > 1e-2 {
				t.Fatalf("%s : n %v t %v, attendu %v %v", c.nom, n, tg, c.n, c.tg)
			}
		}
		if tg[3] != c.tg[3] {
			t.Fatalf("%s : signe %v, attendu %v", c.nom, tg[3], c.tg[3])
		}
		if d := n[0]*tg[0] + n[1]*tg[1] + n[2]*tg[2]; math.Abs(float64(d)) > 1e-5 {
			t.Fatalf("%s : n.t = %v", c.nom, d)
		}
	}
}

// TestGroupeDecorateurRepere (infinite-library 276b8a40) carries a mesh's frame into its group,
// and the GLB writes it as NORMAL and TANGENT in glTF axes; a mesh without its frame keeps normals
// facing up.
func TestGroupeDecorateurRepere(t *testing.T) {
	m := MaillageDecorateur{Maillage: &Mesh{Vertices: [][3]float64{{0, 0, 0}, {1, 0, 0}, {0, 1, 0}}, Triangles: [][3]int{{0, 1, 2}}},
		Materiaux: []uint32{7},
		Normales:  [][3]float32{{0, 1, 0}, {0, 1, 0}, {0, 1, 0}},
		Tangentes: [][4]float32{{1, 0, 0, -1}, {1, 0, 0, -1}, {0, 0, 1, 1}}}
	g := groupeDecorateur(m)
	if len(g.Tangentes) != 12 || g.Normales[1] != 1 || g.Tangentes[3] != -1 || g.Tangentes[10] != 1 {
		t.Fatalf("groupe : normales %v tangentes %v", g.Normales, g.Tangentes)
	}
	doc, bin := &gltfDoc{}, &tamponGLB{}
	attrs := ecritSommetsGroupe(doc, bin, &g)
	lit := func(nom string, n int) []float32 {
		a := doc.Accessors[attrs[nom]]
		v := doc.BufferViews[a.BufferView]
		b := bin.aLecture(v.ByteOffset, a.Count*n*4)
		out := make([]float32, a.Count*n)
		for i := range out {
			out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
		}
		return out
	}
	// Halo (0, 1, 0) is glTF (0, 0, -1); Halo (0, 0, 1) is glTF (0, 1, 0); w is kept.
	if n := lit("NORMAL", 3); n[0] != 0 || n[1] != 0 || n[2] != -1 {
		t.Fatalf("NORMAL %v", n)
	}
	if a := doc.Accessors[attrs["TANGENT"]]; a.Type != "VEC4" || a.Count != 3 {
		t.Fatalf("TANGENT %+v", a)
	}
	if tg := lit("TANGENT", 4); tg[0] != 1 || tg[3] != -1 || tg[8] != 0 || tg[9] != 1 || tg[10] != 0 || tg[11] != 1 {
		t.Fatalf("TANGENT %v", tg)
	}
	m.Normales, m.Tangentes = nil, nil
	if g := groupeDecorateur(m); len(g.Tangentes) != 0 || g.Normales[2] != 1 {
		t.Fatalf("sans repere : normales %v tangentes %v", g.Normales, g.Tangentes)
	}
}

// TestFiltreReperesDecorateurs (infinite-library 276b8a40) keeps the frame only on carpets whose
// every material uses a shader that reads it (shadersRepereDecorateur).
func TestFiltreReperesDecorateurs(t *testing.T) {
	tapis := func(mat uint32) TapisDecorateur {
		return TapisDecorateur{Maillage: GroupeMaillage{Sommets: []float32{0, 0, 0}, Normales: []float32{0, 1, 0},
			Tangentes: []float32{1, 0, 0, 1}, Indices: map[uint32][]uint32{mat: {0, 0, 0}}}}
	}
	m := &MaillageMonde{
		Decorateurs: []TapisDecorateur{tapis(1), tapis(2), tapis(3)},
		Materiaux:   map[uint32]Materiau{1: {Shader: 0xbd7bb1c4}, 2: {Shader: 0x9a375a24}},
	}
	m.filtreReperesDecorateurs()
	if g := m.Decorateurs[0].Maillage; len(g.Tangentes) != 4 || g.Normales[1] != 1 {
		t.Fatalf("bd7bb1c4 : %v %v", g.Normales, g.Tangentes)
	}
	for i := 1; i < 3; i++ {
		if g := m.Decorateurs[i].Maillage; len(g.Tangentes) != 0 || g.Normales[1] != 0 || g.Normales[2] != 1 {
			t.Fatalf("tapis %d : %v %v", i, g.Normales, g.Tangentes)
		}
	}
}
