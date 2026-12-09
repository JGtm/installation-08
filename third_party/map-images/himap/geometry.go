// Package himap — geometry.go : des maillages du tag `rtgo` aux TRIANGLES en repere local.
//
// CHAINE :
//
//	rtgo -> Sections (60 o par maillage) -> LOD render data (148 o) -> index de tampons
//	     -> descripteurs (80 o pour les sommets, 72 o pour les indices)
//	     -> octets dans le BLOB DE RESSOURCES -> dequantification par les bornes du maillage
//
// LA CORRECTION QUI COMPTE (handoff §2.1). Les sommets sont des `u16` BRUTS, jamais des
// `i16 + 32768`. Ecart aux bornes mesure : 5,8 mm avec la bonne lecture contre 84 mm avec
// la mauvaise. Le prototype Python porte encore la mauvaise formule (`geo2.py` ligne 143) —
// ce portage ne la reprend PAS, et tout resultat geometrique produit avant le 2026-07-26
// est entache d'une erreur mediane de 8,4 cm.
package himap

import (
	"encoding/binary"
	"fmt"
	"math"
)

// Tailles d'enregistrement, etablies par la mesure (cf. rtgo.go pour le pas de 144).
const (
	sectionStride    = 60  // un maillage dans le bloc Sections
	lodStride        = 148 // un niveau de detail
	vertexDescStride = 80  // 0x50
	indexDescStride  = 72  // 0x48
)

// Offsets dans un enregistrement de LOD render data.
const (
	lodOffParts        = 0x28
	lodOffVertexBuffer = 0x64
	lodOffIndexBuffer  = 0x8A
)

// Un enregistrement du bloc `parts` d'un LOD (Reclaimer `SubmeshBlock`, 24 o) : le rang du
// materiau dans la liste de l'instance, puis la plage du tampon d'indices qu'il couvre.
const (
	partStride      = 24
	partOffMateriau = 0x00
	partOffDebut    = 0x04
	partOffCompte   = 0x08
)

// Offsets des bornes dans un enregistrement `Per Mesh Data` (144 o).
//
// Les bornes sont PAR MAILLAGE, pas uniques par tag. Le doute etait explicite (§3.2 du
// handoff : Reclaimer place un `BoundingBoxes` unique de 84 octets) et il est tranche par
// la mesure — c'est la lecture par maillage qui rend un ecart aux bornes sous le
// centimetre, cf. TestGeometryDequantification.
const (
	meshOffBoundsMin = 0x44
	meshOffBoundsMax = 0x50
)

// vertexUsagePosition / vertexStridePosition : le tampon des POSITIONS se reconnait a son
// usage et a son pas de 8 octets (u16 x4, la 4e composante nulle).
const (
	vertexUsagePosition  = 10
	vertexStridePosition = 8
)

// quantMax : les sommets sont quantifies sur 16 bits pleins.
const quantMax = 65535.0

// bufferDesc decrit un tampon dans le blob de ressources.
type bufferDesc struct {
	Usage  uint32
	Stride int
	Count  int
	Offset int
	Size   int
}

// Mesh est un maillage decode, en repere LOCAL a son instance.
type Mesh struct {
	Vertices  [][3]float64
	Triangles [][3]int
	// Parts decoupe Triangles par materiau. Un triangle hors de toute part n'a pas de
	// materiau connu ; un maillage sans bloc `parts` en porte une seule, de rang 0.
	Parts []PartMaillage
	// UV : les trois jeux de coordonnees de texture par sommet, lies comme le jeu les lie (uvs :
	// un jeu 1 ou 2 absent reprend le tampon du jeu precedent ; LOCAL-CHANGE (infinite-theater-3d,
	// onyx), infinite-library decode/layer-uv-streams) ; un jeu vaut nil quand ni lui ni son repli
	// ne sont lisibles.
	UV [NJeuxUV][][2]float32
	// Normales (LOCAL-CHANGE (infinite-theater-3d)): the game's unit vertex normals, in the local
	// frame; nil unless read (MeshAvecNormales, geometry_normales.go).
	Normales [][3]float32
	// PoidsFeuillage (LOCAL-CHANGE (infinite-theater-3d, onyx)): the Forge foliage weight per vertex
	// (LOD stream 4, poids_feuillage.go); nil unless read.
	PoidsFeuillage []float32
}

// PartMaillage : les triangles [Debut, Debut+Compte) de Mesh.Triangles, dessines avec le
// materiau de rang Materiau dans Instance.Materiaux.
type PartMaillage struct {
	Materiau int
	Debut    int
	Compte   int
}

// RuntimeGeoAsset est un tag `rtgo` pret a rendre des maillages.
type RuntimeGeoAsset struct {
	info        tagInfo
	geo         RuntimeGeo
	blob        []byte
	vertexDescs []bufferDesc
	indexDescs  []bufferDesc
	// PlafondTriangles remplace MaxTrianglesPerMesh quand il est > 0. Expose parce que ce
	// plafond n'est pas neutre : il decide quel niveau de detail est retenu, et donc si un
	// grand maillage de terrain arrive entier ou grossier.
	PlafondTriangles int
}

// VertexDescCount / IndexDescCount exposent la taille des tables (diagnostic et temoins).
func (a *RuntimeGeoAsset) VertexDescCount() int { return len(a.vertexDescs) }
func (a *RuntimeGeoAsset) IndexDescCount() int  { return len(a.indexDescs) }

// MeshCount rend le nombre de maillages du tag.
func (a *RuntimeGeoAsset) MeshCount() int { return a.geo.MeshCount }

// NewRuntimeGeoAsset assemble tout ce qu'il faut pour decoder les maillages d'un tag `rtgo`.
func NewRuntimeGeoAsset(tag, resourceBlob []byte) (*RuntimeGeoAsset, error) {
	return nouvelAsset(tag, resourceBlob, runtimeGeoFromTagInfo, GroupeRtgo)
}

// NewRenderModelAsset assemble les maillages d'un tag `mode` (render_model) — meme mecanique
// de sections, de descripteurs et de blob que le rtgo, seul le root struct change (rtgo.go).
func NewRenderModelAsset(tag, resourceBlob []byte) (*RuntimeGeoAsset, error) {
	return nouvelAsset(tag, resourceBlob, modeGeoFromTagInfo, GroupeMode)
}

// nouvelAsset decodes the first header candidate that reads; when none does, the error names the
// first candidate's reason (ErrSansSections among them). LOCAL-CHANGE (infinite-theater-3d), ported
// from The Library.
func nouvelAsset(tag, blob []byte, decode func(tagInfo) (RuntimeGeo, error), groupe string) (*RuntimeGeoAsset, error) {
	var premiere error
	for _, ti := range tagCandidates(tag) {
		geo, err := decode(ti)
		if err != nil {
			if premiere == nil {
				premiere = err
			}
			continue
		}
		a := &RuntimeGeoAsset{info: ti, geo: geo, blob: blob}
		a.vertexDescs = a.findDescTable(vertexDescStride, decodeVertexDesc)
		a.indexDescs = a.findDescTable(indexDescStride, decodeIndexDesc)
		return a, nil
	}
	if premiere == nil {
		return nil, fmt.Errorf("himap: unreadable tag %s", groupe)
	}
	return nil, fmt.Errorf("himap: unreadable tag %s: %w", groupe, premiere)
}

// findDescTable retient le data-block qui est un tableau COHERENT de descripteurs.
//
// La table n'est pas designee par un chemin de champs : on la reconnait a son invariant
// interne — `size == count * stride` sur TOUS ses enregistrements. C'est un test qui separe
// (un bloc quelconque ne le verifie pas), et a egalite on garde le plus grand.
func (a *RuntimeGeoAsset) findDescTable(stride int, dec func([]byte) (bufferDesc, bool)) []bufferDesc {
	var best []bufferDesc
	for i := 0; i < a.info.dataBlocks; i++ {
		abs, size := a.info.blockAbs(i)
		if size < stride || size%stride != 0 || abs < 0 || abs+size > len(a.info.tag) {
			continue
		}
		n := size / stride
		out := make([]bufferDesc, 0, n)
		ok := true
		for k := 0; k < n; k++ {
			d, valide := dec(a.info.tag[abs+k*stride : abs+(k+1)*stride])
			if !valide {
				ok = false
				break
			}
			out = append(out, d)
		}
		if ok && len(out) > len(best) {
			best = out
		}
	}
	return best
}

func decodeVertexDesc(r []byte) (bufferDesc, bool) {
	d := bufferDesc{
		Usage:  binary.LittleEndian.Uint32(r[4:]),
		Stride: int(binary.LittleEndian.Uint16(r[8:])),
		Count:  int(binary.LittleEndian.Uint32(r[0x0C:])),
		Offset: int(binary.LittleEndian.Uint32(r[0x10:])),
		Size:   int(binary.LittleEndian.Uint32(r[0x14:])),
	}
	return d, d.Stride > 0 && d.Count > 0 && d.Size == d.Count*d.Stride
}

func decodeIndexDesc(r []byte) (bufferDesc, bool) {
	d := bufferDesc{
		Stride: int(r[1]),
		Count:  int(binary.LittleEndian.Uint32(r[4:])),
		Offset: int(binary.LittleEndian.Uint32(r[8:])),
		Size:   int(binary.LittleEndian.Uint32(r[0x0C:])),
	}
	return d, (d.Stride == 2 || d.Stride == 4) && d.Count > 0 && d.Size == d.Count*d.Stride
}

// lodEntry : un niveau de detail d'un maillage.
//
// `abs` est l'offset ABSOLU de l'enregistrement dans les octets du tag. Il n'est pas la pour
// decorer : les drapeaux de visibilite du LOD (`lod flags`, `lod render flags`, cf.
// filtres_reclaimer.go) ne se lisent nulle part ailleurs, et les recalculer dans un second
// parcours donnerait deux lectures a maintenir du meme bloc.
//
// `bloc` / `rang` situent l'enregistrement dans son data-block : c'est la cle de la
// struct-table pour ses blocs imbriques (`parts`).
type lodEntry struct{ vertexBuf, indexBuf, abs, bloc, rang int }

// lods rend les niveaux de detail d'un maillage.
func (a *RuntimeGeoAsset) lods(meshIndex int) []lodEntry {
	sections := a.geo.SectionsTarget
	if sections < 0 {
		return nil
	}
	cible := -1
	for i := 0; i < a.info.structs; i++ {
		b := a.info.structTab + i*structEntrySize
		if u16(a.info.tag, b+0x10) != 1 || i32(a.info.tag, b+0x18) != sections {
			continue
		}
		if u32(a.info.tag, b+0x1C) == meshIndex*sectionStride {
			cible = i32(a.info.tag, b+0x14)
			break
		}
	}
	if cible < 0 {
		return nil
	}
	abs, size := a.info.blockAbs(cible)
	if abs < 0 || size <= 0 || abs+size > len(a.info.tag) || size%lodStride != 0 {
		return nil
	}
	out := make([]lodEntry, 0, size/lodStride)
	for k := 0; k < size/lodStride; k++ {
		r := a.info.tag[abs+k*lodStride:]
		out = append(out, lodEntry{
			vertexBuf: int(binary.LittleEndian.Uint16(r[lodOffVertexBuffer:])),
			indexBuf:  int(binary.LittleEndian.Uint16(r[lodOffIndexBuffer:])),
			abs:       abs + k*lodStride,
			bloc:      cible,
			rang:      k,
		})
	}
	return out
}

// bounds rend les bornes de dequantification d'un maillage : la boite de quantification du
// tag (premier BoundingBoxBlock, paires min/max entrelacees), commune a tous ses maillages,
// rtgo comme mode.
func (a *RuntimeGeoAsset) bounds(meshIndex int) (mn, mx [3]float64, ok bool) {
	off := a.geo.BoundsAbs + bboxOffBounds
	if meshIndex < 0 || meshIndex >= a.geo.MeshCount || a.geo.BoundsAbs < 0 || off+24 > len(a.info.tag) {
		return mn, mx, false
	}
	for i := 0; i < 3; i++ {
		mn[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(a.info.tag[off+i*8:])))
		mx[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(a.info.tag[off+4+i*8:])))
	}
	return mn, mx, bornesValides(mn, mx)
}

// BornesRendu rend la boite serree d'un maillage en repere local : ses bornes `Per Mesh Data`
// sur un rtgo, la boite du modele sur un mode (qui n'en porte pas par maillage).
func (a *RuntimeGeoAsset) BornesRendu(meshIndex int) (mn, mx [3]float64, ok bool) {
	if a.geo.PerMeshAbs < 0 {
		return a.bounds(meshIndex)
	}
	if meshIndex < 0 || meshIndex >= a.geo.MeshCount {
		return mn, mx, false
	}
	off := a.geo.PerMeshAbs + meshIndex*perMeshStride
	if off+perMeshStride > len(a.info.tag) {
		return mn, mx, false
	}
	for i := 0; i < 3; i++ {
		mn[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(a.info.tag[off+meshOffBoundsMin+i*4:])))
		mx[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(a.info.tag[off+meshOffBoundsMax+i*4:])))
	}
	return mn, mx, bornesValides(mn, mx)
}

// bornesValides rejette une borne NaN ou inversee — dequantifier avec la rendrait des
// coordonnees inventees.
func bornesValides(mn, mx [3]float64) bool {
	for i := 0; i < 3; i++ {
		if math.IsNaN(mn[i]) || math.IsNaN(mx[i]) || mx[i] < mn[i] {
			return false
		}
	}
	return true
}

// MaxTrianglesPerMesh : plafond de finesse. On prend le LOD le plus fin qui tient dessous.
// LOCAL-CHANGE (infinite-theater-3d, onyx): when no LOD fits, the FINEST is kept (it was the last
// in the list): Live Fire's main structure (rtgo 386fcb20 mesh 1) has six LODs from 64,643 to
// 60,165 triangles, none under the cap, and its coarse LOD moved wall faces in front of the
// Academy poster's decals (2026-12-01), for 7% fewer triangles.
const MaxTrianglesPerMesh = 40000

// MeshBuffers rend les descripteurs de tampons du LOD retenu pour un maillage.
//
// Expose pour le diagnostic et pour les temoins : sans lui, on ne peut pas comparer deux
// lectures de dequantification sur les MEMES octets, donc pas departager la bonne.
func (a *RuntimeGeoAsset) MeshBuffers(meshIndex int) (vertex, index bufferDesc, ok bool) {
	l, ok := a.chooseLOD(meshIndex)
	if !ok {
		return vertex, index, false
	}
	return a.vertexDescs[l.vertexBuf], a.indexDescs[l.indexBuf], true
}

// chooseLOD applique la regle de finesse : le LOD le plus fin sous le plafond de
// triangles, sinon le plus fin de tous (LOCAL-CHANGE (infinite-theater-3d, onyx), see
// MaxTrianglesPerMesh), chacun mesure par son nombre de triangles, jamais par sa place dans la liste.
func (a *RuntimeGeoAsset) chooseLOD(meshIndex int) (lodEntry, bool) {
	lods := a.lods(meshIndex)
	if len(lods) == 0 {
		return lodEntry{}, false
	}
	plafond := MaxTrianglesPerMesh
	if a.PlafondTriangles > 0 {
		plafond = a.PlafondTriangles
	}
	// Le LOD le plus FIN sous le plafond, et non le PREMIER de la liste. Rien ne garantit que
	// les niveaux y soient ranges du plus fin au plus grossier, et prendre le premier donnait
	// un maillage a grandes facettes la ou la carte validee est finement triangulee. Cela
	// explique aussi pourquoi relever le plafond ne changeait rien : le premier passait deja.
	return choisitLOD(lods, func(l lodEntry) (int, bool) {
		if l.indexBuf >= len(a.indexDescs) || l.vertexBuf >= len(a.vertexDescs) {
			return 0, false
		}
		return a.indexDescs[l.indexBuf].Count / 3, true
	}, plafond)
}

// choisitLOD (LOCAL-CHANGE (infinite-theater-3d, onyx)) : parmi les LOD lisibles (`triangles`
// rend leur nombre de triangles), le plus fin sous `plafond`, sinon le plus fin de tous.
func choisitLOD(lods []lodEntry, triangles func(lodEntry) (int, bool), plafond int) (lodEntry, bool) {
	choix, mieux := -1, -1
	fin, plus := -1, -1
	for k, l := range lods {
		n, ok := triangles(l)
		if !ok {
			continue
		}
		if n <= plafond && n > mieux {
			mieux, choix = n, k
		}
		if n > plus {
			plus, fin = n, k
		}
	}
	if choix < 0 {
		choix = fin
	}
	if choix < 0 {
		return lodEntry{}, false // no readable LOD
	}
	return lods[choix], true
}

// Blob rend le blob de ressources (lecture seule, pour les temoins).
func (a *RuntimeGeoAsset) Blob() []byte { return a.blob }

// Mesh decode un maillage en repere local. Renvoie nil si le maillage n'est pas exploitable
// (aucun LOD, tampon de positions absent, descripteur hors du blob) — c'est un cas normal,
// pas une erreur : le compte des maillages rendus est publie par l'appelant.
func (a *RuntimeGeoAsset) Mesh(meshIndex int) *Mesh {
	return a.MeshDequant(meshIndex, DequantBrut)
}

// Dequant rend la coordonnee monde d'une composante quantifiee, entre les bornes du maillage.
type Dequant func(q uint16, mn, mx float64) float64

// DequantBrut : la lecture CANONIQUE — l'entier est un u16 brut.
func DequantBrut(q uint16, mn, mx float64) float64 {
	return mn + float64(q)/quantMax*(mx-mn)
}

// DequantSigne : la lecture CONCURRENTE — l'entier serait un i16 decale de 32768. Elle
// n'existe que pour etre departagee par un temoin (cf. `oracle_gamefiles_test.go`) ; ne
// jamais s'en servir pour produire une carte.
func DequantSigne(q uint16, mn, mx float64) float64 {
	return mn + float64(int(int16(q))+32768)/quantMax*(mx-mn)
}

// MeshDequant decode un maillage avec une lecture de quantification donnee.
func (a *RuntimeGeoAsset) MeshDequant(meshIndex int, dq Dequant) *Mesh {
	l, ok := a.chooseLOD(meshIndex)
	if !ok {
		return nil
	}
	return a.meshDuLOD(meshIndex, l, dq)
}

// meshDuLOD decodes one LOD record of a mesh (LOCAL-CHANGE (infinite-theater-3d, onyx): split
// out of MeshDequant so the plants' coarser levels decode too, plantes_niveaux.go; from
// perf/lod-export lod_niveaux.go).
func (a *RuntimeGeoAsset) meshDuLOD(meshIndex int, l lodEntry, dq Dequant) *Mesh {
	if l.vertexBuf >= len(a.vertexDescs) || l.indexBuf >= len(a.indexDescs) {
		return nil
	}
	vd, id := a.vertexDescs[l.vertexBuf], a.indexDescs[l.indexBuf]
	if vd.Usage != vertexUsagePosition || vd.Stride != vertexStridePosition {
		return nil
	}
	if vd.Offset < 0 || vd.Offset+vd.Size > len(a.blob) || id.Offset < 0 || id.Offset+id.Size > len(a.blob) {
		return nil
	}
	mn, mx, okB := a.bounds(meshIndex)
	if !okB {
		return nil
	}

	verts := make([][3]float64, vd.Count)
	for i := 0; i < vd.Count; i++ {
		r := a.blob[vd.Offset+i*vertexStridePosition:]
		for ax := 0; ax < 3; ax++ {
			verts[i][ax] = dq(binary.LittleEndian.Uint16(r[ax*2:]), mn[ax], mx[ax])
		}
	}

	tris, gardes := a.triangles(id, len(verts))
	return &Mesh{Vertices: verts, Triangles: tris, Parts: a.parts(l, gardes, len(tris)), UV: a.uvs(l, len(verts))}
}

// parts lit le bloc `parts` du LOD retenu et traduit chaque plage d'INDICES en plage de
// TRIANGLES gardes. gardes[f] est le nombre de triangles gardes avant la face f (cf.
// triangles) : une face ecartee n'est donc comptee dans aucune part.
func (a *RuntimeGeoAsset) parts(l lodEntry, gardes []int, nTris int) []PartMaillage {
	cible := a.info.subBlockTarget(l.bloc, l.rang*lodStride+lodOffParts)
	if cible < 0 {
		return []PartMaillage{{Materiau: 0, Debut: 0, Compte: nTris}}
	}
	abs, size := a.info.blockAbs(cible)
	if abs < 0 || size <= 0 || abs+size > len(a.info.tag) || size%partStride != 0 {
		return []PartMaillage{{Materiau: 0, Debut: 0, Compte: nTris}}
	}
	faces := len(gardes) - 1
	out := make([]PartMaillage, 0, size/partStride)
	for k := 0; k < size/partStride; k++ {
		r := abs + k*partStride
		f0 := min(max(u32(a.info.tag, r+partOffDebut)/3, 0), faces)
		f1 := min(max(f0+u32(a.info.tag, r+partOffCompte)/3, f0), faces)
		if gardes[f1] > gardes[f0] {
			out = append(out, PartMaillage{
				Materiau: int(int16(u16(a.info.tag, r+partOffMateriau))),
				Debut:    gardes[f0],
				Compte:   gardes[f1] - gardes[f0],
			})
		}
	}
	return out
}

// triangles lit le tampon d'indices et rend les faces dont les trois sommets existent, avec
// le compte cumule des faces gardees (gardes[f] = gardees avant la face f, len = faces+1).
//
// Une face dont un indice depasse le tampon de sommets est ECARTEE, pas corrigee : elle
// signale un appariement LOD/tampon faux, et la rendre inventerait de la geometrie.
func (a *RuntimeGeoAsset) triangles(id bufferDesc, nVerts int) ([][3]int, []int) {
	out := make([][3]int, 0, id.Count/3)
	gardes := make([]int, 0, id.Count/3+1)
	for i := 0; i+2 < id.Count; i += 3 {
		gardes = append(gardes, len(out))
		var t [3]int
		hors := false
		for k := 0; k < 3; k++ {
			var v int
			if id.Stride == 2 {
				v = int(binary.LittleEndian.Uint16(a.blob[id.Offset+(i+k)*2:]))
			} else {
				v = int(binary.LittleEndian.Uint32(a.blob[id.Offset+(i+k)*4:]))
			}
			if v >= nVerts {
				hors = true
				break
			}
			t[k] = v
		}
		if !hors {
			out = append(out, t)
		}
	}
	return out, append(gardes, len(out))
}
