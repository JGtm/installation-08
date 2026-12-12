// Package himap — glb_props_animes.go (LOCAL-CHANGE (infinite-library)): an animated device's
// placements (props_animes.go) in the full GLB, as a skinned prop with its clips.
//
//	object node  : the Forge object's pose (matrix), as for any kit piece (glb_poses.go)
//	  prop node  : `<kind>@<object>` ("rack@37"), the piece's pose in the object's frame (matrix),
//	               extras CleProp (extrasProp)
//	    joints   : one node per render model node, named as NomDuNoeud names it, in local
//	               translation / rotation / scale of the rest pose (glb_peau.go ajouteOs); the
//	               skeleton's root is a child of the prop node
//	    meshes   : `structure` (and `ombre`) nodes, a mesh with JOINTS_0 / WEIGHTS_0 and the
//	               instance's skin, no transform of their own
//	skins        : one per prop, its joints in skeleton order, the inverse bind matrices of the
//	               device model (one accessor per model, shared by its props)
//	animations   : per prop and clip, `<kind>:<clip>@<object>` ("rack:open@37"), channels on the
//	               prop's joints; every prop of one device model reads the SAME time and value
//	               accessors (a clip's data is written once), only the channels differ
//
// The static placement (light export, or a device whose prop cannot be written) is untouched.
package himap

import (
	"fmt"
)

// CleProp : la cle des extras d'un noeud de prop anime et de ses animations.
const CleProp = "levelupProp"

// propEcrit : le noeud d'un prop et sa peau.
type propEcrit struct {
	noeud, peau int
}

// ecrivainProps ecrit les props animes d'une couche de variante, les donnees partagees une fois.
type ecrivainProps struct {
	doc *gltfDoc
	bin *tamponGLB
	pv  *PosesVariante
	// rang: LOCAL-CHANGE (onyx), this tree's one-value material rank (glb_poses.go meshDePose).
	rang func(uint32) int
	// donnees, erreurs et matrices : par rang de dispositif (PoseVariante.Anime), les donnees de
	// ses clips, l'erreur qui les a empechees, l'accesseur de ses matrices inverses de liaison.
	donnees    map[int][]donneesAnimationGLB
	erreurs    map[int]error
	matrices   map[int]int
	geometries map[int]*geometrieGLB
	meshes     map[string]int
	props      map[cleProp]propEcrit
}

func nouvelEcrivainProps(doc *gltfDoc, bin *tamponGLB, pv *PosesVariante, rang func(uint32) int) *ecrivainProps {
	return &ecrivainProps{doc: doc, bin: bin, pv: pv, rang: rang, donnees: map[int][]donneesAnimationGLB{},
		erreurs: map[int]error{}, matrices: map[int]int{}, geometries: map[int]*geometrieGLB{},
		meshes: map[string]int{}, props: map[cleProp]propEcrit{}}
}

// pose ecrit le placement p d'un dispositif : son prop (la premiere fois pour cet objet et cette
// piece), puis son maillage a peau sous le prop. Une erreur avant tout noeud ecrit : le placement
// est alors a ecrire statique.
func (e *ecrivainProps) pose(p PoseVariante, parentDe func(PoseVariante) int) error {
	pr, err := e.prop(p, parentDe)
	if err != nil {
		return err
	}
	g := &e.pv.Geometries[p.Geometrie]
	mesh := meshDePose(e.doc, e.pv, p, e.geometrie(p.Geometrie), e.rang, e.meshes)
	if mesh < 0 {
		return nil
	}
	peau := pr.peau
	e.doc.Nodes = append(e.doc.Nodes, gltfNode{Name: nomGroupePose(g.Ombre), Mesh: &mesh, Skin: &peau})
	e.doc.Nodes[pr.noeud].Children = append(e.doc.Nodes[pr.noeud].Children, len(e.doc.Nodes)-1)
	return nil
}

// geometrie rend les accesseurs de la geometrie i avec ses influences, ecrits une fois. Ils sont
// a part de ceux du placement statique de la meme geometrie : un mesh a peau ne partage pas ses
// attributs avec un mesh qui n'en a pas.
func (e *ecrivainProps) geometrie(i int) *geometrieGLB {
	if g, ok := e.geometries[i]; ok {
		return g
	}
	src := &e.pv.Geometries[i]
	attributs := ecritSommetsGroupe(e.doc, e.bin, &src.Maillage)
	attributs["JOINTS_0"], attributs["WEIGHTS_0"] = ajouteInfluences(e.doc, e.bin, src.Influences)
	cles, indices := ecritIndicesGroupe(e.doc, e.bin, &src.Maillage)
	g := &geometrieGLB{attributs: attributs, cles: cles, indices: indices}
	e.geometries[i] = g
	return g
}

// prop rend le prop du placement p, ecrit la premiere fois : son noeud sous celui de l'objet, ses
// os, sa peau et ses animations.
func (e *ecrivainProps) prop(p PoseVariante, parentDe func(PoseVariante) int) (propEcrit, error) {
	k := cleDeProp(p)
	if pr, ok := e.props[k]; ok {
		return pr, nil
	}
	ma := e.pv.Animes[p.Anime-1]
	donnees, err := e.donneesDe(p.Anime, ma)
	if err != nil {
		return propEcrit{}, err
	}
	parent := parentDe(p)
	nom := fmt.Sprintf("%s@%d", ma.Sorte, p.Objet)
	noeud := len(e.doc.Nodes)
	e.doc.Nodes = append(e.doc.Nodes, gltfNode{Name: nom, Matrix: matriceGLTF(*p.Locale)})
	e.doc.Nodes[parent].Children = append(e.doc.Nodes[parent].Children, noeud)
	base := len(e.doc.Nodes)
	racine, err := ajouteOs(e.doc, &ModeleAPeau{Noeuds: ma.Noeuds, Noms: ma.Noms})
	if err != nil { // the skeleton was checked by litModeleAnime
		return propEcrit{}, err
	}
	e.doc.Nodes[noeud].Children = append(e.doc.Nodes[noeud].Children, racine)
	skin := gltfSkin{InverseBindMatrices: e.matricesDe(p.Anime, ma), Skeleton: &racine}
	for i := range ma.Noeuds {
		skin.Joints = append(skin.Joints, base+i)
	}
	e.doc.Skins = append(e.doc.Skins, skin)
	animations := map[string]string{}
	for i, c := range ma.Clips {
		nomA := fmt.Sprintf("%s:%s@%d", ma.Sorte, c.Nom, p.Objet)
		e.doc.Animations = append(e.doc.Animations, donnees[i].animation(nomA, base, map[string]any{
			CleProp: map[string]any{"kind": ma.Sorte, "clip": c.Nom, "object": p.Objet, "node": nom},
		}))
		animations[c.Nom] = nomA
	}
	var rangGrenade *int
	if r, ok := e.pv.grenadeRang(p.Objet); ok {
		rangGrenade = &r
	}
	e.doc.Nodes[noeud].Extras = map[string]any{CleProp: extrasProp(ma, p.Objet, animations, rangGrenade)}
	pr := propEcrit{noeud: noeud, peau: len(e.doc.Skins) - 1}
	e.props[k] = pr
	return pr, nil
}

// donneesDe rend les donnees des clips du dispositif de rang `rang`, ecrites une fois.
func (e *ecrivainProps) donneesDe(rang int, ma *ModeleAnime) ([]donneesAnimationGLB, error) {
	if err := e.erreurs[rang]; err != nil {
		return nil, err
	}
	if d, ok := e.donnees[rang]; ok {
		return d, nil
	}
	out := make([]donneesAnimationGLB, 0, len(ma.Clips))
	for _, c := range ma.Clips {
		d, err := ecritDonneesAnimation(e.doc, e.bin, c)
		if err != nil {
			e.erreurs[rang] = fmt.Errorf("%s, clip %s : %w", ma.Sorte, c.Nom, err)
			return nil, e.erreurs[rang]
		}
		out = append(out, d)
	}
	e.donnees[rang] = out
	return out, nil
}

// matricesDe rend l'accesseur des matrices inverses de liaison du dispositif, ecrit une fois.
func (e *ecrivainProps) matricesDe(rang int, ma *ModeleAnime) int {
	if acc, ok := e.matrices[rang]; ok {
		return acc
	}
	acc := ajouteMatricesInverses(e.doc, e.bin, ma.Noeuds)
	e.matrices[rang] = acc
	return acc
}

// extrasProp decrit un prop : sa sorte, son objet Forge (rang dans le `.mvar`), sa machine, son
// render model et son graphe, ses animations par clip et le marqueur de son arme (axes glTF, dans
// le repere de son os). `grenadeRang` (LOCAL-CHANGE (infinite-theater-3d, onyx)) est le rang de
// type de l'item porte par un pad de recharge (PosesVariante.GrenadeRanks), nil sinon : le
// consommateur le met sur chaque prise grenade du prop.
func extrasProp(ma *ModeleAnime, objet int, animations map[string]string, grenadeRang *int) map[string]any {
	out := map[string]any{
		"kind": ma.Sorte, "object": objet, "mach": fmt.Sprintf("%08x", ma.Mach),
		"renderModel": fmt.Sprintf("%08x", ma.Modele), "graph": fmt.Sprintf("%08x", ma.Graphe),
		"animations": animations,
	}
	if grenadeRang != nil {
		out["grenadeRank"] = *grenadeRang
	}
	// LOCAL-CHANGE (infinite-theater-3d): a device posed by its position (props_position.go)
	// carries its cooked position speed (positions per second).
	if ma.Sorte == SortePosition && ma.VitessePosition > 0 {
		out["positionSpeed"] = ma.VitessePosition
	}
	if m := ma.Marqueur; m != nil {
		_, q, _ := trsGLTF(Noeud{Quat: m.Rotation, Scale: 1})
		out["weaponMarker"] = map[string]any{
			"marker": fmt.Sprintf("%08x", m.Nom), "joint": ma.Noms[m.Noeud], "jointIndex": m.Noeud,
			"translation": versGLTF(m.Translation), "rotation": q,
		}
	}
	if len(ma.PrisesGrenade) > 0 {
		prises := make([]map[string]any, 0, len(ma.PrisesGrenade))
		for _, p := range ma.PrisesGrenade {
			_, q, _ := trsGLTF(Noeud{Quat: p.Rotation, Scale: 1})
			prises = append(prises, map[string]any{
				"marker": fmt.Sprintf("%08x", p.Nom), "joint": ma.Noms[p.Noeud], "jointIndex": p.Noeud,
				"translation": versGLTF(p.Translation), "rotation": q,
			})
		}
		out["grenadeSockets"] = prises
	}
	return out
}
