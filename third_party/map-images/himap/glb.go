// Package himap — glb.go : ecriture glTF 2.0 binaire (GLB) du maillage monde d'une carte.
//
// AXES : le monde Halo est Z vers le haut, glTF est Y vers le haut. Le fichier porte
// (x, z, -y) du monde Halo ; un consommateur qui veut les coordonnees du rejeu applique
// l'inverse (x, -z, y). Blender et three.js lisent donc la carte debout sans reglage.
//
// Un noeud par groupe non vide (`structure`, `decor`, `ombre`) ; dans chaque groupe, une primitive par
// materiau du jeu, toutes sur le meme tampon de sommets. Chaque materiau glTF porte en
// `extras` le GlobalID du tag `mat `, son shader et son mode de melange ; un materiau non
// opaque est publie `BLEND` pour qu'un lecteur generique le montre translucide, un materiau a
// decoupe `MASK` avec son masque (glb_masques.go), un materiau de niveau en couches ses couches
// en `extras` (glb_couches.go), un materiau de surface dure (arme) sa couleur neutre cuite, sa
// matiere et sa normale (glb_surface.go). Chaque groupe porte les trois jeux de coordonnees lus,
// `TEXCOORD_0` a `TEXCOORD_2`.
//
// SOLEIL : quand `MaillageMonde.Soleil` est pose, `scenes[0].extras.levelupSun.dir` porte sa
// direction en AXES HALO (non convertis : c'est une donnee, pas un sommet), vers le soleil.
// EXPOSITION : quand `MaillageMonde.Exposition` est posee, `scenes[0].extras.levelupExposure`
// (exposition.go).
// SONDES : quand `MaillageMonde.Sondes` est pose, `scenes[0].extras.levelupProbes` (glb_sondes.go) ;
// LUMIERES posees : `scenes[0].extras.levelupLights` (glb_lumieres.go) ; OBJETS d'une couche de
// variante : `scenes[0].extras.levelupObjects` (glb_objets.go).
package himap

// LOCAL-CHANGE: user-visible strings translated to English.

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"math"
	"slices"
)

const (
	glbMagic       = 0x46546C67 // "glTF"
	glbVersion     = 2
	glbChunkJSON   = 0x4E4F534A // "JSON"
	glbChunkBIN    = 0x004E4942 // "BIN\0"
	glComponentF32 = 5126
	glComponentU32 = 5125
	glComponentU16 = 5123
	glComponentI16 = 5122
	glArrayBuffer  = 34962
	glIndexBuffer  = 34963
	glTriangles    = 4
)

type gltfDoc struct {
	Asset       gltfAsset        `json:"asset"`
	Scene       int              `json:"scene"`
	Scenes      []gltfScene      `json:"scenes"`
	Nodes       []gltfNode       `json:"nodes"`
	Meshes      []gltfMesh       `json:"meshes"`
	Skins       []gltfSkin       `json:"skins,omitempty"`
	Animations  []gltfAnimation  `json:"animations,omitempty"`
	Materials   []gltfMaterial   `json:"materials,omitempty"`
	Textures    []gltfTexture    `json:"textures,omitempty"`
	Images      []gltfImage      `json:"images,omitempty"`
	Samplers    []gltfSampler    `json:"samplers,omitempty"`
	ExtUsed     []string         `json:"extensionsUsed,omitempty"`
	Accessors   []gltfAccessor   `json:"accessors"`
	BufferViews []gltfBufferView `json:"bufferViews"`
	Buffers     []gltfBuffer     `json:"buffers"`

	// imagesDifferees (LOCAL-CHANGE (infinite-theater-3d, onyx)): deferred image encodes, in
	// pending order; each bufferView is a placeholder (offset 0, length 0) until ecritImagesDifferees
	// appends its bytes to the binary buffer and fills it in.
	imagesDifferees []imageDiffere
	// recodees (LOCAL-CHANGE (infinite-theater-3d)): MaillageMonde.ImagesRecodees.
	recodees bool
}

// imageDiffere (LOCAL-CHANGE (infinite-theater-3d, onyx)): a pending image whose encoding runs in
// parallel and whose bytes are appended in pending order by ecritImagesDifferees.
type imageDiffere struct {
	bufferView int
	encode     func() ([]byte, error)
}

type gltfAsset struct {
	Version   string         `json:"version"`
	Generator string         `json:"generator"`
	Extras    map[string]any `json:"extras,omitempty"`
}

type gltfScene struct {
	Nodes  []int          `json:"nodes"`
	Extras map[string]any `json:"extras,omitempty"`
}

// CleSoleilGLB : la cle de `scenes[0].extras` qui porte le soleil de la carte.
const CleSoleilGLB = "levelupSun"

// extrasSoleil rend `{"dir": [x, y, z]}` (axes Halo, vers le soleil), plus "color" et
// "intensity" quand le jeu les declare ; nil sans soleil.
func extrasSoleil(s *Soleil) map[string]any {
	if s == nil {
		return nil
	}
	v := map[string]any{"dir": s.Direction}
	if s.AvecCouleur {
		v["color"] = s.Couleur
	}
	if s.AvecIntensite {
		v["intensity"] = s.Intensite
	}
	return map[string]any{CleSoleilGLB: v}
}

// gltfNode : un noeud de maillage (Mesh pose) ou un os d'une peau (glb_peau.go : TRS locale, enfants).
type gltfNode struct {
	Name        string      `json:"name"`
	Mesh        *int        `json:"mesh,omitempty"`
	Skin        *int        `json:"skin,omitempty"`
	Children    []int       `json:"children,omitempty"`
	Translation *[3]float32 `json:"translation,omitempty"`
	Rotation    *[4]float32 `json:"rotation,omitempty"`
	Scale       *[3]float32 `json:"scale,omitempty"`
	// Matrix (LOCAL-CHANGE (infinite-theater-3d)): the placement of a variant object's shared
	// model, column-major, in glTF axes (glb_poses.go).
	Matrix *[16]float32 `json:"matrix,omitempty"`
	// Extensions (LOCAL-CHANGE (infinite-theater-3d)): EXT_mesh_gpu_instancing for scattered
	// decorators (glb_decorateurs.go).
	Extensions map[string]any `json:"extensions,omitempty"`
	// Extras (LOCAL-CHANGE (onyx), from infinite-library 069e0ad): an animated prop's description
	// (glb_props_animes.go CleProp).
	Extras map[string]any `json:"extras,omitempty"`
}

type gltfMesh struct {
	Name       string          `json:"name"`
	Primitives []gltfPrimitive `json:"primitives"`
}

type gltfPrimitive struct {
	Attributes map[string]int `json:"attributes"`
	Indices    int            `json:"indices"`
	Material   int            `json:"material"`
	Mode       int            `json:"mode"`
}

type gltfMaterial struct {
	Name        string   `json:"name"`
	AlphaMode   string   `json:"alphaMode"`
	AlphaCutoff *float32 `json:"alphaCutoff,omitempty"`
	DoubleSided bool     `json:"doubleSided"`
	PBR         gltfPBR  `json:"pbrMetallicRoughness"`
	// Emission : cf. glb_emissif.go.
	EmissiveFactor *[3]float32 `json:"emissiveFactor,omitempty"`
	// EmissiveTexture (LOCAL-CHANGE (infinite-theater-3d)): the mask of the light, cf. glb_emissif.go.
	EmissiveTexture *gltfTextureInfo `json:"emissiveTexture,omitempty"`
	// NormalTexture : cf. glb_surface.go.
	NormalTexture *gltfTextureInfo `json:"normalTexture,omitempty"`
	Extensions    map[string]any   `json:"extensions,omitempty"`
	Extras        map[string]any   `json:"extras"`
	// DecoupeApplique : le masque de decoupe est porte par l'alpha de la couleur de base
	// (materiau en couches a decoupe), pas par un materiau MASK a part. Le lecteur applique
	// un alpha test sur sa couleur de base.
	DecoupeApplique bool `json:"-"`
}

type gltfPBR struct {
	BaseColorFactor          [4]float32       `json:"baseColorFactor"`
	BaseColorTexture         *gltfTextureInfo `json:"baseColorTexture,omitempty"`
	MetallicFactor           float32          `json:"metallicFactor"`
	RoughnessFactor          float32          `json:"roughnessFactor"`
	MetallicRoughnessTexture *gltfTextureInfo `json:"metallicRoughnessTexture,omitempty"`
}

type gltfAccessor struct {
	BufferView    int       `json:"bufferView"`
	ComponentType int       `json:"componentType"`
	Count         int       `json:"count"`
	Type          string    `json:"type"`
	Min           []float32 `json:"min,omitempty"`
	Max           []float32 `json:"max,omitempty"`
	// Normalized : un entier lu comme une fraction de son etendue (rotations d'animation en i16).
	Normalized bool `json:"normalized,omitempty"`
}

type gltfBufferView struct {
	Buffer     int `json:"buffer"`
	ByteOffset int `json:"byteOffset"`
	ByteLength int `json:"byteLength"`
	Target     int `json:"target,omitempty"`
}

type gltfBuffer struct {
	ByteLength int `json:"byteLength"`
}

// ecritGLB ecrit le maillage monde en GLB. `extras` est publie tel quel dans `asset.extras`
// (module source, noms affiches).
func EcritGLB(w io.Writer, m *MaillageMonde, generateur string, extras map[string]any) error {
	doc, bin, err := documentGLB(m, generateur, extras)
	if err != nil {
		return err
	}
	return termineGLB(w, doc, bin, racinesGLB(doc.Nodes))
}

// racinesGLB rend les noeuds qu'aucun autre ne porte en enfant : les racines de la scene.
func racinesGLB(noeuds []gltfNode) []int {
	enfant := make([]bool, len(noeuds))
	for _, n := range noeuds {
		for _, c := range n.Children {
			enfant[c] = true
		}
	}
	racines := make([]int, 0, len(noeuds))
	for i := range noeuds {
		if !enfant[i] {
			racines = append(racines, i)
		}
	}
	return racines
}

// documentGLB assemble le document d'un maillage : un noeud par groupe non vide, les materiaux et
// leurs images, les extras de la scene. La liste des noeuds racines reste a poser (termineGLB).
func documentGLB(m *MaillageMonde, generateur string, extras map[string]any) (*gltfDoc, *tamponGLB, error) {
	doc := &gltfDoc{
		Asset: gltfAsset{Version: "2.0", Generator: generateur, Extras: extras},
	}
	doc.recodees = m.ImagesRecodees // LOCAL-CHANGE (infinite-theater-3d)
	groupes := []struct {
		nom string
		g   *GroupeMaillage
	}{{"structure", &m.Structure}, {"structureTerrain", &m.Terrain}, {"decor", &m.Decor}, {"ombre", &m.Ombre}}
	bin := &tamponGLB{}
	mats := ecrivainMateriaux{doc: doc, bin: bin, m: m, rangs: map[matKey]int{}}
	m.retireSansDessin() // LOCAL-CHANGE (infinite-theater-3d, onyx): relief-only decals, decal.go
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the indices each group's materials take must match
	// the array extrasReflexions publishes, which skips a probe that fails to stack.
	probes := UsableReflectionProbes(m.Reflexions)
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the probes the merged map would pick with the plants
	// still baked in (glb_plantes.go), for the structure and decor groups and the plants alike.
	sondesPlantes := sondesAvecPlantes(m, probes)
	for _, gr := range groupes {
		if gr.g.Triangles() == 0 {
			continue
		}
		var s map[uint32]int
		if gr.nom == "structure" || gr.nom == "decor" {
			s = sondesPlantes[gr.nom == "decor"]
		}
		s = probesOfGroup(gr.g, s, probes) // LOCAL-CHANGE (infinite-theater-3d): on every core
		ajouteGroupeSondes(doc, bin, gr.nom, gr.g, func(id uint32) int { return s[id] }, mats.rangSonde)
	}
	ajoutePlantes(doc, bin, m.Plantes, sondesPlantes, mats.rangSonde)
	// LOCAL-CHANGE (infinite-theater-3d): infinite-library 48a4c9b — the measured mobiles, one
	// node each, their motion in the node's extras.
	ecritMobiles(doc, m, func(nom string, g *GroupeMaillage) {
		ajouteGroupe(doc, bin, nom, g, probes, func(id uint32, _ int) int { return mats.rang(id) })
	})
	ajouteDecorateurs(doc, bin, m.Decorateurs, mats.rang)
	// LOCAL-CHANGE (infinite-theater-3d, onyx): only a Forge foliage geometry with a transmission
	// keeps its weights (poids_feuillage.go).
	m.Poses.gardePoidsFeuillage(m.transmetFeuillage)
	ajoutePosesVariante(doc, bin, m.Poses, mats.rang)
	if mats.err != nil {
		return nil, nil, fmt.Errorf("material textures: %w", mats.err)
	}
	if len(doc.Nodes) == 0 && !m.SansStructure { // LOCAL-CHANGE (infinite-theater-3d): SansStructure
		return nil, nil, fmt.Errorf("empty mesh")
	}
	scene := extrasEclairage(m)
	// LOCAL-CHANGE: publish Forge lighting independently of canvas fog and sky.
	for k, v := range extrasAtmosphereForge(m.AtmosphereForge) {
		scene[k] = v
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the variant's Reflection Volumes (forge_reflections.go).
	if refl := extrasReflexionsForge(m.ReflexionsForge); refl != nil {
		scene[CleReflexionsForgeGLB] = refl
	}
	if sondes := ajouteSondes(doc, bin, m.Sondes); sondes != nil {
		scene[CleSondesGLB] = sondes
	}
	// LOCAL-CHANGE: publish the baked type-4 sun independently of dynamic sky lighting.
	if sun := extrasSoleilStatique(m.Lumieres); sun != nil {
		scene["levelupBakedSun"] = sun
	}
	// LOCAL-CHANGE (onyx, infinite-library 76c8ae9): each distinct spot gobo embedded once as PNG.
	if lumieres := extrasLumieres(m.Lumieres, texturesGobos(doc, bin, m.Gobos)); lumieres != nil {
		scene[CleLumieresGLB] = lumieres
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): light cones (cones.go, glb_cones.go).
	if cones := extrasCones(doc, bin, m.Cones, m.ConesDecodes); cones != nil {
		scene[CleConesGLB] = cones
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): placed lens flares and flocks (lens_scenario.go,
	// flocks_scenario.go, glb_placements.go), ported from infinite-library.
	if lenses := extrasLensFlares(m.LensFlares); lenses != nil {
		scene[CleLensFlaresGLB] = lenses
	}
	if flocks := extrasFlocks(m.Flocks); flocks != nil {
		scene[CleFlocksGLB] = flocks
	}
	if objets := extrasObjets(m.Objets); objets != nil {
		scene[CleObjetsGLB] = objets
	}
	if reflexions := extrasReflexions(doc, bin, probes); reflexions != nil { // LOCAL-CHANGE (onyx)
		scene[CleReflexionGLB] = reflexions
	}
	// LOCAL-CHANGE (onyx): the level's color-grade LUT (infinite-library 25e63ba).
	if grade := extrasGrade(doc, bin, m.Grade); grade != nil {
		scene[CleGradeGLB] = grade
	}
	// LOCAL-CHANGE (onyx): the scenario's sky dome (ciel_objet.go, glb_ciel_objet.go).
	if dome := extrasCielObjet(doc, bin, m.CielObjet); dome != nil {
		scene[CleCielObjetGLB] = dome
	}
	if len(scene) == 0 {
		scene = nil
	}
	doc.Scenes = []gltfScene{{Extras: scene}}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the materials and every other group that adds
	// images are done; encode their pending images here, on all cores.
	if err := doc.ecritImagesDifferees(bin); err != nil {
		return nil, nil, fmt.Errorf("deferred images: %w", err)
	}
	return doc, bin, nil
}

// termineGLB pose les noeuds racines de la scene et ecrit le conteneur.
func termineGLB(w io.Writer, doc *gltfDoc, bin *tamponGLB, racines []int) error {
	doc.Scenes[0].Nodes = racines
	// LOCAL-CHANGE (infinite-theater-3d, onyx): filet de securite — les images differees en
	// attente s'ecrivent AVANT la serialisation du JSON : leurs vues tampon doivent porter leurs
	// vrais offset et longueur dans le document ecrit, et la longueur du buffer inclure leurs octets.
	if err := doc.ecritImagesDifferees(bin); err != nil {
		return fmt.Errorf("deferred images: %w", err)
	}
	doc.Buffers = []gltfBuffer{{ByteLength: bin.Len()}}
	js, err := json.Marshal(doc)
	if err != nil {
		// LOCAL-CHANGE (infinite-theater-3d): name the first node that carries a non-finite value
		// (JSON has none), so a failed build points at its source.
		for i, n := range doc.Nodes {
			if _, e := json.Marshal(n); e != nil {
				return fmt.Errorf("glTF json: node %d %q: %w", i, n.Name, e)
			}
		}
		return fmt.Errorf("glTF json: %w", err)
	}
	return ecritConteneurGLB(w, js, bin)
}

// ecrivainMateriaux traduit les materiaux du jeu en materiaux glTF, un par GlobalID, avec leurs
// images (couches, surface dure, decoupe). La premiere erreur d'image est gardee dans `err`.
type ecrivainMateriaux struct {
	doc      *gltfDoc
	bin      *tamponGLB
	m        *MaillageMonde
	rangs    map[matKey]int
	masques  masquesGLB
	couches  couchesGLB
	surfaces surfacesGLB
	brutes   surfacesBrutesGLB
	// surfacesLues (LOCAL-CHANGE (infinite-theater-3d)): the images of the baked hard surfaces of a
	// model whose painted ones are stored (surface_images.go texturesSurface), nil: unreadable.
	surfacesLues map[surfaceImageKey]*Texture
	err          error
}

// matKey is a material variant: the game material's GlobalID, and the reflection probe index
// (probe_assign.go) assigned to the group it draws in, -1 for none. The same game material drawn
// near two probes becomes two glTF materials sharing every image (only the small JSON object and
// its "reflectionProbe" extra repeat).
// LOCAL-CHANGE (infinite-theater-3d, onyx): ported from The Library (85a64c2).
type matKey struct {
	id    uint32
	probe int
}

// rang rend l'index glTF du materiau `id` sans sonde de reflexion (decorateurs, poses).
func (e *ecrivainMateriaux) rang(id uint32) int { return e.rangSonde(id, -1) }

// rangSonde rend l'index glTF du materiau `id` pour la sonde de reflexion `probe` (-1 : aucune),
// en l'ecrivant la premiere fois pour ce couple.
func (e *ecrivainMateriaux) rangSonde(id uint32, probe int) int {
	k := matKey{id, probe}
	if r, ok := e.rangs[k]; ok {
		return r
	}
	if s, ok := e.m.surfacesSombres[id]; ok { // LOCAL-CHANGE (infinite-theater-3d)
		e.rangs[k] = len(e.doc.Materials)
		e.doc.Materials = append(e.doc.Materials, surfaceSombreGLTF(id, s))
		return e.rangs[k]
	}
	source := id
	if t, ok := e.m.teintesForge[id]; ok {
		source = t.source
	}
	g := materiauGLTF(source, e.m.Materiaux)
	t, teinte := e.m.teintesForge[id]
	if mat, connu := e.m.Materiaux[source]; connu {
		if teinte && t.couches != nil {
			// LOCAL-CHANGE (infinite-theater-3d): the source's layers repainted by a Forge style.
			mat.Couches = t.couches
		}
		e.appliqueImages(&g, mat, e.m.SurfacesBrutes || e.m.SurfacesBrutesDe[source])
	}
	if teinte && t.couches == nil {
		g.PBR.BaseColorFactor = [4]float32{t.teinte.Couleur[0], t.teinte.Couleur[1], t.teinte.Couleur[2], 1}
		g.PBR.RoughnessFactor, g.PBR.MetallicFactor = t.teinte.Rugosite, t.teinte.Metal
		g.Extras["teinte"] = t.teinte.Couleur
	}
	if probe >= 0 {
		g.Extras["reflectionProbe"] = probe
	}
	e.rangs[k] = len(e.doc.Materials)
	e.doc.Materials = append(e.doc.Materials, g)
	return e.rangs[k]
}

func (e *ecrivainMateriaux) appliqueImages(g *gltfMaterial, mat Materiau, brute bool) {
	garde := func(err error) {
		if err != nil && e.err == nil {
			e.err = err
		}
	}
	if mat.Emissif != nil {
		appliqueEmissif(e.doc, g, *mat.Emissif)
		// LOCAL-CHANGE (infinite-theater-3d): the light's mask, on the color map's coordinates.
		jeu := jeuUVDiffus
		if mat.Couches != nil {
			jeu = mat.Couches.JeuUV
			if mat.Emissif.CanalMasque != 0 && mat.Couches.Style != nil {
				jeu = jeuUVMacro
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the screens family's picture is on the mesh's
		// third UV set (UV2, the game's TEXCOORD2; 01f8ba5a:703-710).
		if mat.Emissif.JeuBitmap > 0 {
			jeu = mat.Emissif.JeuBitmap
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f: see-through
		// self-illuminated materials (additive glows like fb43df97, holographic signs and tabletop
		// overlays like 8d92ecba) emit without diffuse/specular/environment lighting: replace the
		// pale-blue glass placeholder (materiauGLTF) with a black base and export their blend flag
		// (top-level extras.additive / extras.unlit) and coverage mask.
		seeThroughLight := !mat.Opaque() && !mat.Vitre() && g.EmissiveFactor != nil
		additiveLight := mat.Melange == MelangeAdditif || mat.Melange == MelangeMaximum || mat.Melange == 29
		alphaLight := mat.Melange == MelangeAlpha || mat.Melange == MelangeAlphaPremultiplie
		role := imageCouleur
		switch {
		case mat.Emissif.CanalMasque != 0:
			role = roleEmissionCanal(mat.Emissif.CanalMasque)
		// LOCAL-CHANGE (infinite-theater-3d, onyx): an opaque diffuse_emissive lamp is lit by its
		// map's red channel only (Emissif.CanalRouge); its RGB drew a warm picture as amber light.
		case mat.Emissif.CanalRouge && mat.Opaque():
			role = roleEmissionCanal(MasqueCanalR)
		// LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f: the tabletop holo
		// form's coverage is the emissive map's green channel, not the picture's own alpha
		// (fa3ea30f); it must win over imageCouleurAlpha.
		case seeThroughLight && alphaLight && mat.Emissif.MasqueVert:
			role = imageEmissionMasqueVert
		case seeThroughLight && alphaLight:
			role = imageEmissionMasque
		// LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-11-29: an alpha-blended emitter (blend 3 or
		// 5) keeps its picture's own alpha, which the viewer blends it over what is behind by
		// (mapModel.ts seeThroughBlending; infinite-library sweep-blend.md, mismatch B).
		case !mat.Opaque() && !mat.Vitre() && alphaLight:
			role = imageCouleurAlpha
		// LOCAL-CHANGE (infinite-theater-3d): a sign whose shader never weighs its light by the
		// picture's alpha (Emissif.ImageRGB, the holographic sign with its stereoscopic branch off)
		// adds its RGB as it is; folding the alpha in darkened Streets' GAUSS ad (8767c413).
		case mat.Emissif.ImageRGB:
			role = imageEmissionEcran
		case !mat.Opaque() && !mat.Vitre():
			// A see-through additive emitter adds its picture where its alpha covers:
			// the alpha is folded into the color (glb_couches.go, imageEmissionAlpha).
			role = imageEmissionAlpha
		// LOCAL-CHANGE (infinite-theater-3d, onyx): a screen's picture, its RGB without its alpha
		// (170fd0e8 samples base_emissive_map's rgb only); every other emitter keeps imageCouleur.
		case mat.Emissif.Ecran:
			role = imageEmissionEcran
		}
		tex, err := e.couches.texture(e.doc, e.bin, cleImage{mat.Emissif.Bitmap, role}, e.m.TexturesCouches)
		garde(err)
		if tex != pasDeTexture && g.EmissiveFactor != nil {
			g.EmissiveTexture = &gltfTextureInfo{Index: tex, TexCoord: jeu}
			if t := mat.Emissif.Transfo; t != nil {
				g.EmissiveTexture.Extensions = map[string]any{
					extTextureTransform: map[string]any{"offset": t.Decalage, "scale": t.Echelle},
				}
			}
			// LOCAL-CHANGE (infinite-theater-3d): a strip of n images (ImagesEmissives) shows its first
			// one; `emissionImages` says which input picks the image, for a viewer that moves the
			// offset by k/n to image k.
			if n := e.m.ImagesEmissives[mat.Emissif.Bitmap]; n > 1 {
				echelle, decalage := [2]float32{1, 1}, [2]float32{0, 0}
				if t := mat.Emissif.Transfo; t != nil {
					echelle, decalage = t.Echelle, t.Decalage
				}
				g.EmissiveTexture.Extensions = map[string]any{
					extTextureTransform: map[string]any{"offset": [2]float32{decalage[0] / float32(n), decalage[1]}, "scale": [2]float32{echelle[0] / float32(n), echelle[1]}},
				}
				if im := mat.Emissif.Images; im != nil {
					g.Extras["emissionImages"] = map[string]any{"entree": im.Entree, "min": im.Min, "max": im.Max, "nombre": n}
				}
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx), infinite-library 96c132f: the see-through
		// self-illuminated material draws unlit (the game's shader computes zero diffuse, specular
		// and environment terms): a black base, and the blend flag the viewer needs on top level.
		if seeThroughLight && additiveLight {
			g.PBR.BaseColorFactor = [4]float32{0, 0, 0, 0}
			g.PBR.RoughnessFactor, g.PBR.MetallicFactor = 1, 0
			g.Extras["additive"] = true
		} else if seeThroughLight && alphaLight {
			op := mat.Emissif.Opacite
			if op <= 0 {
				op = 1
			}
			g.PBR.BaseColorFactor = [4]float32{0, 0, 0, min(op, 1)}
			g.PBR.RoughnessFactor, g.PBR.MetallicFactor = 1, 0
			if g.EmissiveTexture != nil {
				bt := *g.EmissiveTexture
				g.PBR.BaseColorTexture = &bt
			}
			g.Extras["unlit"] = true
		}
		if mat.Emissif.Image && g.EmissiveFactor != nil {
			g.Extras["emissionImage"] = true
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the holographic sign's border mask
		// (BordureEmissive), its channels exact, on the mesh's second coordinate set.
		if b := mat.Emissif.Bordure; b != nil && g.EmissiveFactor != nil {
			tex, err := e.couches.texture(e.doc, e.bin, cleImage{b.Bitmap, imageHologram}, e.m.TexturesCouches)
			garde(err)
			if tex != pasDeTexture {
				g.Extras["emissionBordure"] = map[string]any{
					"texture": tex, "texCoord": jeuUVBordure, "scale": b.Transfo.Echelle, "offset": b.Transfo.Decalage,
					"srgb": e.m.TexturesCouches[b.Bitmap].SRGB, "minValue": b.Plancher, "borderIntensity": b.IntensiteBord,
				}
			}
		}
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the screens family (shader 170fd0e8,
		// 01f8ba5a): its blend weight (a lerp between the lit surface and the lit picture, not a
		// multiplier) and its scanline term, the bitmap kept exact (all channels) on UV2. On its
		// own, not under the sign's border: a screen material has no border (bordureEnseigne is
		// shaderEnseigneHolo alone).
		if mat.Emissif.Ecran && g.EmissiveFactor != nil {
			fam := map[string]any{"montant": mat.Emissif.Montant}
			if s := mat.Emissif.Scanline; s != nil {
				tex, err := e.couches.texture(e.doc, e.bin, cleImage{s.Bitmap, imageHologram}, e.m.TexturesCouches)
				garde(err)
				if tex != pasDeTexture {
					fam["scanline"] = map[string]any{
						"texture": tex, "texCoord": jeuUVNiveau, "scale": s.Transfo.Echelle, "offset": s.Transfo.Decalage,
						"panning": s.Panning, "white": s.Blanc, "black": s.Noir,
						"srgb": e.m.TexturesCouches[s.Bitmap].SRGB,
					}
				}
			}
			// Its control map, whose blue channel masks the picture (cb^2) and the lit surface under
			// it (1 - cb), on UV0 (01f8ba5a:650-656, 2140-2162), its channels exact. Its red is the
			// surface's roughness through the remap `roughness` (white, black; 198-199) and its
			// alpha the metal mask (245-256).
			if k := mat.Emissif.Controle; k != nil {
				tex, err := e.couches.texture(e.doc, e.bin, cleImage{k.Bitmap, imageHologram}, e.m.TexturesCouches)
				garde(err)
				if tex != pasDeTexture {
					fam["control"] = map[string]any{
						"texture": tex, "texCoord": jeuUVControleEcran, "scale": k.Transfo.Echelle, "offset": k.Transfo.Decalage,
						"srgb": e.m.TexturesCouches[k.Bitmap].SRGB, "roughness": [2]float32{k.RugositeBlanc, k.RugositeNoir},
					}
				}
			}
			g.Extras["screenFamily"] = fam
		}
		// The game's animated parameters of the light (emissif_fonctions.go): a viewer without
		// them draws the still light.
		if len(mat.Emissif.Animations) > 0 && g.EmissiveFactor != nil {
			g.Extras["emissionAnim"] = mat.Emissif.Animations
		}
		// LOCAL-CHANGE (infinite-theater-3d): preserve object-input mappings separately from time animations.
		if len(mat.Emissif.Objets) > 0 && g.EmissiveFactor != nil {
			g.Extras["emissionObject"] = mat.Emissif.Objets
		}
	}
	aDecoupe := mat.Decoupe != nil
	var masque *Texture
	if aDecoupe {
		// LOCAL-CHANGE (infinite-theater-3d): an alpha-only cut (a Forge ASG, a foliage atlas) on
		// a texture without transparency cuts nothing; the material stays opaque. A format without
		// alpha reads a full alpha (Ekur exports it without "_t" and its use_alpha is off); an
		// alpha that never crosses the threshold (an unused channel, near zero) would cut nothing
		// or the whole surface, so it stays opaque too.
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the crossing is judged on a^Puissance + Ajout
		// (alphaTrancheDecoupe), the value the cut compares; the same as alphaTranche at 1 and 0.
		if t, ok := e.m.Masques[mat.Decoupe.Bitmap]; ok && !(mat.Decoupe.AlphaSeul && (t.Monocanal || !alphaTrancheDecoupe(t.Image, mat.Decoupe))) {
			masque = &t
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a see-through layered film (Materiau.Couverture)
	// carries the share of what is behind it that it covers; the viewer blends its layers at it.
	if c, ok := mat.Couverture(func(b uint32) (float64, bool) {
		t, ok := e.m.TexturesCouches[b]
		if !ok {
			return 0, false
		}
		return alphaMoyen(t)
	}); ok && c < 1 {
		g.Extras["couverture"] = float32(c)
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx), 2026-12-05: the layered glass d6e5b80a's alpha
	// scalars (verre_couches.go); its coverage above is their mean alpha.
	if v := mat.VerreCouches; v != nil {
		g.Extras["verreCouches"] = v.extrasVerre()
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a see-through film (FilmDegrade) carries its layers
	// too, on its BLEND material.
	if mat.CouchesExportees() {
		garde(e.couches.applique(e.doc, e.bin, g, mat.Couches, e.m.TexturesCouches, nouveauDecoupe(masque, mat.Decoupe)))
		if aDecoupe && masque != nil {
			g.AlphaMode = "MASK"
			seuil := mat.Decoupe.Seuil
			g.AlphaCutoff = &seuil
			decoupe := map[string]any{"bitmap": mat.Decoupe.Bitmap, "seuil": mat.Decoupe.Seuil}
			// LOCAL-CHANGE (infinite-theater-3d, onyx): a cut read by name (decoupeParNoms) also
			// names its power and add; both are already baked into the base color's alpha.
			if mat.Decoupe.Noms {
				decoupe["puissance"], decoupe["ajout"] = mat.Decoupe.Puissance, mat.Decoupe.Ajout
			}
			g.Extras["decoupe"] = decoupe
			g.DecoupeApplique = true
		}
	}
	switch {
	// LOCAL-CHANGE (infinite-theater-3d): a library build stores the painted surfaces' images beside
	// its GLBs, and reads a baked one's on demand (surface_images.go).
	case mat.Surface != nil && mat.Opaque() && brute && e.m.surfaceImages != nil:
		garde(e.brutes.appliqueStockees(e.doc, g, mat.Surface, e.m.surfaceImages, e.m.coteSurfaceDure()))
	case mat.Surface != nil && mat.Opaque() && brute:
		garde(e.brutes.applique(e.doc, e.bin, g, mat.Surface, e.m.TexturesCouches))
	case mat.Surface != nil && mat.Opaque():
		garde(e.surfaces.applique(e.doc, e.bin, g, mat.Surface, e.texturesSurface(mat.Surface)))
	}
	if aDecoupe && masque != nil && mat.Couches == nil {
		garde(e.masques.applique(e.doc, e.bin, g, mat.Decoupe, *masque))
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library e3eca56d: an energy
	// blade's own Hologram material (hologram.go), in place of the untextured tinted-glass
	// fallback materiauGLTF gave it.
	if h := mat.Hologramme; h != nil {
		hx, err := e.hologramExtras(h)
		garde(err)
		if hx != nil {
			g.Extras["hologram"] = hx
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a water material's own fields and textures (eau.go).
	if w := mat.Eau; w != nil {
		wx, err := e.eauExtras(w)
		garde(err)
		if wx != nil {
			g.Extras["eau"] = wx
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): the glass's control and streaks maps as glTF
	// textures (verre_opacite.go), under extras.verreCartes.
	if v := mat.VerreOpacite; v != nil && v.Surface != nil {
		cartes, err := e.verreCartes(v.Surface)
		garde(err)
		if len(cartes) > 0 {
			g.Extras["verreCartes"] = cartes
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a colored sheet decal baked to its base color with
	// its coverage in alpha, its normal map beside it (decal.go).
	if mat.decalImprime() {
		d := mat.Decal
		tex, err := e.couches.decalFeuille(e.doc, e.bin, d.Feuille, d.Couleurs, e.m.TexturesCouches)
		garde(err)
		if tex != pasDeTexture {
			g.PBR.BaseColorFactor = [4]float32{1, 1, 1, 1}
			g.PBR.BaseColorTexture = &gltfTextureInfo{Index: tex, TexCoord: jeuUVDiffus}
		}
		if d.Normale != 0 {
			tex, err := e.couches.texture(e.doc, e.bin, cleImage{d.Normale, imageNormale}, e.m.TexturesCouches)
			garde(err)
			if tex != pasDeTexture {
				g.NormalTexture = &gltfTextureInfo{Index: tex, TexCoord: jeuUVDiffus}
			}
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): a layered decal (graffiti, posters): its first
	// layer's color map with its own alpha, times the layer's tint, its normal map beside it
	// (decal.go decalCouches).
	if mat.decalCouches() {
		k := mat.Couches.Couches[0]
		jeu := mat.Couches.JeuUV
		if k.JeuUV != nil { // LOCAL-CHANGE (infinite-theater-3d, onyx): the layer's own set
			jeu = *k.JeuUV
		}
		tex, err := e.couches.texture(e.doc, e.bin, cleImage{k.Bitmap, imageCouleurAlpha}, e.m.TexturesCouches)
		garde(err)
		// out.a = decal_opacity x color_map.a, color = (tint x) color_map.rgb, straight alpha
		// (Library decal-alpha-dxil.md, CONFIRMED on d898a5bd, 7c525e14, 3b180e22, 12f0febe).
		g.PBR.BaseColorFactor = [4]float32{k.Teinte[0], k.Teinte[1], k.Teinte[2], min(max(k.Opacite, 0), 1)}
		// A shader that declares decal_tint_color writes tint x color_map.rgb (decal.go
		// teinteDecalDuShader): Recharge's blue wall stripe de4fa8d6 (shader 177ed750).
		if t := mat.TeinteDecal; t != nil {
			for i := range 3 {
				g.PBR.BaseColorFactor[i] *= t[i]
			}
		}
		if tex != pasDeTexture {
			g.PBR.BaseColorTexture = &gltfTextureInfo{Index: tex, TexCoord: jeu, Extensions: map[string]any{
				extTextureTransform: map[string]any{"offset": k.Transfo.Decalage, "scale": k.Transfo.Echelle},
			}}
		}
		// A masked decal (decal.go masqueDecalDuShader): out.a also takes decal_opacity and the
		// mask's red, the mask on the same uv set with no transform (the viewer's alpha map,
		// mapModel decalPrintMaterial).
		if o := mat.OpaciteDecal; o != nil {
			g.PBR.BaseColorFactor[3] *= min(max(*o, 0), 1)
		}
		if mat.MasqueDecal != 0 {
			masque, err := e.couches.texture(e.doc, e.bin, cleImage{mat.MasqueDecal, imageMasqueDecal}, e.m.TexturesCouches)
			garde(err)
			if masque != pasDeTexture {
				g.Extras["decalMasque"] = map[string]any{"index": masque, "texCoord": jeu}
			}
		}
		if k.Normale != 0 {
			tex, err := e.couches.texture(e.doc, e.bin, cleImage{k.Normale, imageNormale}, e.m.TexturesCouches)
			garde(err)
			if tex != pasDeTexture {
				g.NormalTexture = &gltfTextureInfo{Index: tex, TexCoord: jeu, Extensions: map[string]any{
					extTextureTransform: map[string]any{"offset": k.TransfoNormale.Decalage, "scale": k.TransfoNormale.Echelle},
				}}
			}
		}
	}
}

// verreCartes (LOCAL-CHANGE (infinite-theater-3d, onyx)): the glass's bound control maps as this
// document's glTF textures (four channels exact, the role water's textures use), each with its
// transform [scale x, scale y, offset x, offset y]: {"controle": {...}, "stries": {...}}.
func (e *ecrivainMateriaux) verreCartes(s *VerreSurface) (map[string]any, error) {
	out := map[string]any{}
	for _, k := range []struct {
		nom string
		id  uint32
		tr  Transfo
	}{{"controle", s.Controle, s.TransfoCtrl}, {"stries", s.CarteStries, s.TransfoStries}} {
		if k.id == 0 {
			continue
		}
		t, err := e.couches.texture(e.doc, e.bin, cleImage{k.id, imageHologram}, e.m.TexturesCouches)
		if err != nil {
			return nil, err
		}
		if t == pasDeTexture {
			continue
		}
		out[k.nom] = map[string]any{"index": t, "transform": [4]float32{k.tr.Echelle[0], k.tr.Echelle[1], k.tr.Decalage[0], k.tr.Decalage[1]}}
	}
	return out, nil
}

// hologramExtras (LOCAL-CHANGE (infinite-theater-3d, onyx), ported from infinite-library e3eca56d
// glb_textures.go hologramExtras): extras.hologram of a blade: its images as this document's glTF
// textures, and its transforms, values, scrolls, colors, blend and exposure
// (energyField3d.ts). nil without a shape or palette texture that resolved.
func (e *ecrivainMateriaux) hologramExtras(h *Hologramme) (map[string]any, error) {
	tex := map[string]int{}
	srgb := map[string]bool{}
	for _, role := range slices.Sorted(maps.Keys(h.Textures)) { // in order: the same blade gives the same file
		id := h.Textures[role]
		t, err := e.couches.texture(e.doc, e.bin, cleImage{id, imageHologram}, e.m.TexturesCouches)
		if err != nil {
			return nil, err
		}
		if t == pasDeTexture {
			continue
		}
		tex[role] = t
		if src, ok := e.m.TexturesCouches[id]; ok {
			srgb[role] = src.SRGB
		}
	}
	if _, ok := tex["texAlpha"]; !ok {
		return nil, nil
	}
	if _, ok := tex["palette"]; !ok {
		return nil, nil
	}
	transforms := map[string][4]float32{}
	for role, tr := range h.Transforms {
		transforms[role] = [4]float32{tr.Echelle[0], tr.Echelle[1], tr.Decalage[0], tr.Decalage[1]}
	}
	scrolls := make([]map[string]any, 0, len(h.Scrolls))
	for _, s := range h.Scrolls {
		scrolls = append(scrolls, map[string]any{"target": s.Target, "component": s.Component, "from": s.From, "to": s.To,
			"frequency": s.Frequency})
	}
	return map[string]any{
		"textures": tex, "srgb": srgb, "clamp": HologramClamped, "transforms": transforms,
		"values": h.Values, "scrolls": scrolls, "revealColor": h.RevealColor, "paletteHue": h.PaletteHue,
		"additive": h.Additive, "exposure": HologramExposure,
	}, nil
}

// materiauGLTF traduit un materiau du jeu sans ses textures : gris opaque, ou bleute
// translucide pour un melange non opaque ou une vitre (`extras.vitre`). Couches et decoupe s'y
// ajoutent ensuite.
func materiauGLTF(id uint32, table map[uint32]Materiau) gltfMaterial {
	mat, connu := table[id]
	g := gltfMaterial{
		Name: fmt.Sprintf("mat_%08x", id), AlphaMode: "OPAQUE", DoubleSided: true,
		PBR:    gltfPBR{BaseColorFactor: [4]float32{0.7, 0.7, 0.7, 1}, RoughnessFactor: 1},
		Extras: map[string]any{"id": id, "connu": connu},
	}
	if !connu {
		return g
	}
	g.Extras["shader"], g.Extras["melange"] = mat.Shader, mat.melangeEcrit() // LOCAL-CHANGE (infinite-theater-3d)
	if mat.Pochoir != nil {
		g.Extras["pochoir"] = mat.Pochoir
	}
	if mat.decalBlend() {
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the viewer draws a decal print blended, with
		// depth write off and a negative polygon offset (mapModel decalPrintMaterial).
		g.Extras["decal"] = true
	}
	if mat.Vitre() {
		g.Extras["vitre"] = true
		// LOCAL-CHANGE (infinite-theater-3d, onyx): the glass shader's own opacity and color
		// (verre_opacite.go); the viewer draws it instead of the clear glass placeholder.
		if mat.VerreOpacite != nil {
			g.Extras["verre"] = mat.VerreOpacite
		}
	}
	if !mat.Opaque() || mat.Vitre() {
		g.AlphaMode = "BLEND"
		g.PBR.BaseColorFactor = [4]float32{0.6, 0.8, 1, 0.25}
	}
	// LOCAL-CHANGE (infinite-theater-3d, onyx): water writes an opaque color of its own (its program's
	// alpha is the literal 1.0, eau.go): a flat stand-in of its fog color, at its roughness. The
	// viewer draws it from extras.eau.
	if w := mat.Eau; w != nil {
		c := w.couleurBase()
		g.AlphaMode = "OPAQUE"
		g.PBR.BaseColorFactor = [4]float32{c[0], c[1], c[2], 1}
		g.PBR.RoughnessFactor = min(max(w.Valeurs["water_roughness"], 0), 1)
	}
	return g
}

// ajouteGroupe verse un groupe dans le tampon binaire : sommets convertis en axes glTF, puis
// les indices de chaque materiau, chacun aligne sur 4 octets.
// LOCAL-CHANGE (infinite-theater-3d, onyx): `probes` gives each material of the group the
// reflection probe nearest its own indices' centroid (probe_assign.go, ported from The Library).
func ajouteGroupe(doc *gltfDoc, bin *tamponGLB, nom string, g *GroupeMaillage, probes []ProbeReflexion, rangMateriau func(id uint32, probe int) int) {
	ajouteGroupeSondes(doc, bin, nom, g, func(id uint32) int { return probeForIndices(g, g.Indices[id], probes) }, rangMateriau)
}

// ajouteGroupeSondes is ajouteGroupe with each material's reflection probe given by `sonde`
// (LOCAL-CHANGE (infinite-theater-3d, onyx): the plants, glb_plantes.go).
func ajouteGroupeSondes(doc *gltfDoc, bin *tamponGLB, nom string, g *GroupeMaillage, sonde func(id uint32) int, rangMateriau func(id uint32, probe int) int) {
	rangMesh := meshGroupeSondes(doc, bin, nom, g, sonde, rangMateriau)
	doc.Nodes = append(doc.Nodes, gltfNode{Name: nom, Mesh: &rangMesh})
}

// meshGroupeSondes writes a group as a mesh without a node and returns its index (LOCAL-CHANGE
// (infinite-theater-3d, onyx): the plants' coarser levels, glb_plantes.go).
func meshGroupeSondes(doc *gltfDoc, bin *tamponGLB, nom string, g *GroupeMaillage, sonde func(id uint32) int, rangMateriau func(id uint32, probe int) int) int {
	attributs := ecritSommetsGroupe(doc, bin, g)
	ids, indices := ecritIndicesGroupe(doc, bin, g)
	mesh := gltfMesh{Name: nom}
	for k, id := range ids {
		mesh.Primitives = append(mesh.Primitives, gltfPrimitive{
			Attributes: attributs, Indices: indices[k],
			Material: rangMateriau(id, sonde(id)), Mode: glTriangles,
		})
	}
	doc.Meshes = append(doc.Meshes, mesh)
	return len(doc.Meshes) - 1
}

// ecritSommetsGroupe verse les sommets d'un groupe (convertis en axes glTF), ses normales et ses
// jeux de coordonnees, et rend les attributs de ses primitives.
func ecritSommetsGroupe(doc *gltfDoc, bin *tamponGLB, g *GroupeMaillage) map[string]int {
	lo := []float32{float32(math.Inf(1)), float32(math.Inf(1)), float32(math.Inf(1))}
	hi := []float32{float32(math.Inf(-1)), float32(math.Inf(-1)), float32(math.Inf(-1))}
	for i := 0; i+2 < len(g.Sommets); i += 3 {
		x, y, z := g.Sommets[i], g.Sommets[i+2], -g.Sommets[i+1]
		lo[0], lo[1], lo[2] = min(lo[0], x), min(lo[1], y), min(lo[2], z)
		hi[0], hi[1], hi[2] = max(hi[0], x), max(hi[1], y), max(hi[2], z)
	}
	offSommets := bin.Len()
	bin.ajouteAxes(g.Sommets) // LOCAL-CHANGE (infinite-theater-3d)
	doc.BufferViews = append(doc.BufferViews,
		gltfBufferView{ByteOffset: offSommets, ByteLength: bin.Len() - offSommets, Target: glArrayBuffer})
	position := len(doc.Accessors)
	doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1,
		ComponentType: glComponentF32, Count: len(g.Sommets) / 3, Type: "VEC3", Min: lo, Max: hi})
	attributs := map[string]int{"POSITION": position}
	ajouteNormalesGLB(doc, bin, g, attributs)
	ajoutePoidsGLB(doc, bin, g, attributs) // LOCAL-CHANGE (infinite-theater-3d, onyx): poids_feuillage.go
	for j, uv := range g.UV {
		if len(uv) != 2*(len(g.Sommets)/3) {
			continue
		}
		offUV := bin.Len()
		bin.ajouteF32(uv) // LOCAL-CHANGE (infinite-theater-3d)
		doc.BufferViews = append(doc.BufferViews,
			gltfBufferView{ByteOffset: offUV, ByteLength: bin.Len() - offUV, Target: glArrayBuffer})
		attributs[fmt.Sprintf("TEXCOORD_%d", j)] = len(doc.Accessors)
		doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1,
			ComponentType: glComponentF32, Count: len(uv) / 2, Type: "VEC2"})
	}
	return attributs
}

// ecritIndicesGroupe verse les indices de chaque cle d'un groupe, chacun aligne sur 4 octets, dans
// l'ordre des cles, et rend les cles et l'accesseur de chacune.
func ecritIndicesGroupe(doc *gltfDoc, bin *tamponGLB, g *GroupeMaillage) ([]uint32, []int) {
	ids := make([]uint32, 0, len(g.Indices))
	for id, ix := range g.Indices {
		if len(ix) > 0 {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids) // ordre stable : deux exports de la meme carte rendent le meme fichier
	accesseurs := make([]int, 0, len(ids))
	for _, id := range ids {
		offIndices := bin.Len()
		bin.ajouteU32(g.Indices[id]) // LOCAL-CHANGE (infinite-theater-3d)
		doc.BufferViews = append(doc.BufferViews,
			gltfBufferView{ByteOffset: offIndices, ByteLength: bin.Len() - offIndices, Target: glIndexBuffer})
		doc.Accessors = append(doc.Accessors, gltfAccessor{BufferView: len(doc.BufferViews) - 1,
			ComponentType: glComponentU32, Count: len(g.Indices[id]), Type: "SCALAR"})
		accesseurs = append(accesseurs, len(doc.Accessors)-1)
	}
	return ids, accesseurs
}

// ecritConteneurGLB ecrit l'en-tete et les deux blocs, chacun complete a 4 octets (espaces
// pour le JSON, zeros pour le binaire, comme l'exige la specification). Le bloc binaire part
// vers `w` sans etre recopie : il pese l'essentiel du fichier.
func ecritConteneurGLB(w io.Writer, js []byte, bin *tamponGLB) error {
	js = completeA4(js, ' ')
	bourrage := make([]byte, (4-bin.Len()%4)%4)
	lenBin := bin.Len() + len(bourrage)
	total := 12 + 8 + len(js) + 8 + lenBin
	var tete bytes.Buffer
	for _, v := range []uint32{glbMagic, glbVersion, uint32(total), uint32(len(js)), glbChunkJSON} {
		_ = binary.Write(&tete, binary.LittleEndian, v)
	}
	tete.Write(js)
	_ = binary.Write(&tete, binary.LittleEndian, uint32(lenBin))
	_ = binary.Write(&tete, binary.LittleEndian, uint32(glbChunkBIN))
	if _, err := w.Write(tete.Bytes()); err != nil {
		return err
	}
	if _, err := bin.WriteTo(w); err != nil {
		return err
	}
	_, err := w.Write(bourrage)
	return err
}

func completeA4(b []byte, octet byte) []byte {
	for len(b)%4 != 0 {
		b = append(b, octet)
	}
	return b
}
