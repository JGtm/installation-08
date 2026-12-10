// Package himap — props_animes.go (LOCAL-CHANGE (infinite-library)): the Forge devices a variant
// layer writes as ANIMATED props instead of baking them static.
//
// Six machines a Forge kit places move parts the game animates: the weapon rack (`mach`
// 600ee7cb: two doors that slide open and closed, a bar that fills while the weapon respawns),
// the power weapon pad (`mach` fca8a400: a ring that fills), the power-up pad (`mach` 418ec009,
// a ring that fills), the equipment dispenser (`mach` 58f5b4af: two doors that open and close
// around the equipment, a bar that fills), the grenade dispenser (`mach` f6ff874b: doors that
// open, an orbiting ring that fills, open and closed) and the vehicle pad (`mach` 61f03e87, a
// bar that fills as the vehicle respawns). None of these animations is on the graph of the
// machine's own model; each is on the graph its `Rani` tag names (docs/SOLVED.md "Weapon racks
// and pads"). Such a kit piece keeps its placement in the layer (same meshes, materials, style,
// box) and also carries a ModeleAnime: its render model's skeleton, the influences of each of
// its sections (peau.go), the clips that move it, decoded by the graph reader
// (animations_codec.go) and laid on the model's nodes by name, and the weapon marker. The full
// GLB writes it as a skinned prop (glb_props_animes.go); the light export draws it static.
//
// Only the machines of sortesProps are animated: their clips carry keys a consumer can play
// (empty, open, close, fill, idle, fillopen). The item-mount spin clips (a weapon slowly turning
// on its mount) are not written: the view spins the item itself. Other machines with Rani clips
// keep the static bake.
package himap

import (
	"context"
	"fmt"
	"log/slog"
)

// GroupeRani : le groupe des jeux d'animations (`Rani`) qui nomment le graphe d'un objet.
const GroupeRani = "Rani"

// MarqueurArmeProp : le StringID du marqueur ou un dispositif tient son arme (sur l'os du plateau
// 03e84948 du ratelier).
const MarqueurArmeProp uint32 = 0x630cde8c

// clipProp : un clip d'un dispositif, par le nom (StringID) de son animation dans le graphe, et la
// cle sous laquelle le GLB l'ecrit.
type clipProp struct {
	nom uint32
	cle string
}

// sorteProp : une sorte de dispositif anime et ses clips, dans l'ordre d'ecriture.
type sorteProp struct {
	sorte string
	clips []clipProp
}

// sortesProps : les machines ecrites en props animes, leurs clips et les cles sous lesquelles le
// GLB les ecrit. Les cles nomment ce que le clip fait : `empty` (le dispositif vide, au repos),
// `open`/`close` (les portes), `fill` (la progression de respawn, a porte close), `fillopen`
// (la meme progression, porte ouverte), `idle` (la pose de repos). Les clips de rotation de
// l'objet posee sur son emplanture (b56ddd4e au ratelier, 0df2d678 a l'equipement, 947ecdb4 a la
// grenade, 626da04c au power-up) ne sont pas ecrits : la vue fait tourner l'objet elle-meme. Les
// clips non decodables du codec 10 (l'ouverture de la grenade 65d9cf0f, du power-up a0d44d61,
// 78433730 et fcfa5b1b a la grenade) ne sont pas ecrits non plus : le dispositif reste alors
// statique pour ce mouvement-la.
var sortesProps = map[uint32]sorteProp{
	0x600ee7cb: {"rack", []clipProp{{0x84a2014d, "empty"}, {0x7034eb83, "open"}, {0xd2fa6abf, "close"}, {0x71f378df, "fill"}}},
	0xfca8a400: {"pad", []clipProp{{0x1957e61e, "fill"}, {0x2cad18df, "idle"}, {0x7473a39a, "open"}, {0xe3417133, "close"}}}, // LOCAL-CHANGE (infinite-theater-3d): open/close swapped to the state machine's (ansm 6ba347af)
	0x418ec009: {"powerup", []clipProp{{0x201a8519, "fill"}}},
	0x58f5b4af: {"equip", []clipProp{{0x64c4be9a, "fill"}, {0x7943ce0f, "open"}, {0xf8239b21, "close"}}},
	0xf6ff874b: {"grenade", []clipProp{{0x53ecc802, "fill"}, {0x83f9039d, "fillopen"}, {0x4b055f0b, "close"}}},
	0x61f03e87: {"vehicle", []clipProp{{0x4421fe13, "fill"}}},
}

// MarqueurProp : le marqueur d'arme d'un dispositif, dans le repere de son noeud.
type MarqueurProp struct {
	Nom         uint32
	Noeud       int
	Translation [3]float64
	// Rotation : quaternion (x, y, z, w), axes Halo.
	Rotation [4]float64
}

// ModeleAnime : ce que les instances d'un dispositif anime partagent.
type ModeleAnime struct {
	// Sorte : "rack", "pad", "powerup", "equip", "grenade" ou "vehicle" (sortesProps).
	Sorte string
	// Mach, Graphe et Modele : la machine, le graphe `jmad` des clips et le render model `mode`.
	Mach, Graphe, Modele uint32
	// Noeuds et Noms : le squelette du render model et le nom de chaque noeud (NomDuNoeud).
	Noeuds []Noeud
	Noms   []string
	// Clips : les clips decodes, une piste par noeud, sous leur cle (clipProp.cle).
	Clips []ClipGLB
	// Marqueur : le marqueur d'arme, nil quand le modele n'en porte pas.
	Marqueur *MarqueurProp
	// PrisesGrenade : les prises de la grenade (les marqueurs poses sur un noeud enfant direct de la
	// racine du modele), nil hors de la sorte "grenade". La machine nomme les grenades (grfr, pmcg)
	// mais ne code pas laquelle sur quelle prise ; la vue assigne les types par un arrangement
	// documente.
	PrisesGrenade []MarqueurProp
	// VitessePosition (LOCAL-CHANGE (infinite-theater-3d)) : la vitesse de position cuite de la
	// machine (positions par seconde, props_position.go), 0 hors de la sorte SortePosition.
	VitessePosition float64
	// influences : celles de chaque maillage du modele qui a des sommets (a.Mesh non nil).
	influences map[int][]Influences
}

// memeModele dit si deux ModeleAnime decrivent le meme dispositif (deux types Forge qui posent le
// meme kit le lisent chacun).
func (ma *ModeleAnime) memeModele(o *ModeleAnime) bool {
	return ma.Mach == o.Mach && ma.Modele == o.Modele && ma.Graphe == o.Graphe
}

// influencesDe rend les influences des sommets de la geometrie des maillages `maillages`, dans
// l'ordre de geometrieLocale ; false quand un maillage n'en a pas.
func (ma *ModeleAnime) influencesDe(a *RuntimeGeoAsset, maillages []int) ([]Influences, bool) {
	var out []Influences
	for _, k := range maillages {
		if a.Mesh(k) == nil {
			continue
		}
		inf, ok := ma.influences[k]
		if !ok {
			return nil, false
		}
		out = append(out, inf...)
	}
	return out, true
}

// modeleAnimeDe rend le ModeleAnime d'une piece de kit `mach` dessinee par le `mode` `modele` aux
// maillages `maillages` de `a` ; nil quand la machine n'est pas une sorte animee, ou quand une
// piece manque (graphe, clip, peau) : la piece reste alors cuite, et la raison est journalisee.
func modeleAnimeDe(ctx context.Context, idx *ModuleIndex, mach uint32, machTag []byte, modele uint32, a *RuntimeGeoAsset, maillages []int) *ModeleAnime {
	sorte, ok := sortesProps[mach]
	if !ok {
		// LOCAL-CHANGE (infinite-theater-3d): any other device machine posed by its device
		// position (props_position.go), nil when its model names no position action.
		return modeleDispositifDe(ctx, idx, mach, machTag, modele, a, maillages)
	}
	ma, err := litModeleAnime(idx, sorte, mach, machTag, modele, a, maillages)
	if err != nil {
		slog.WarnContext(ctx, "dispositif Forge laisse statique", "mach", fmt.Sprintf("%08x", mach), "sorte", sorte.sorte, "err", err)
		return nil
	}
	slog.DebugContext(ctx, "dispositif Forge anime", "mach", fmt.Sprintf("%08x", mach), "sorte", ma.Sorte,
		"graphe", fmt.Sprintf("%08x", ma.Graphe), "noeuds", len(ma.Noeuds), "clips", len(ma.Clips), "marqueur", ma.Marqueur != nil)
	return ma
}

// litModeleAnime lit le squelette, le graphe, les clips, les influences et le marqueur d'un
// dispositif.
func litModeleAnime(idx *ModuleIndex, sorte sorteProp, mach uint32, machTag []byte, modele uint32, a *RuntimeGeoAsset, maillages []int) (*ModeleAnime, error) {
	graphe := func(noeuds []Noeud) (*GrapheAnimation, error) { return grapheDuDispositif(idx, machTag, noeuds) }
	return litModeleAnimeAvec(idx, graphe, func(*GrapheAnimation) sorteProp { return sorte }, mach, machTag, modele, a, maillages)
}

// litModeleAnimeAvec (LOCAL-CHANGE (infinite-theater-3d)) is litModeleAnime with the graph found by
// `graphe` and the sorte (its clips) given by `sorteDe` once the graph is known (props_position.go).
func litModeleAnimeAvec(idx *ModuleIndex, graphe func([]Noeud) (*GrapheAnimation, error), sorteDe func(*GrapheAnimation) sorteProp,
	mach uint32, machTag []byte, modele uint32, a *RuntimeGeoAsset, maillages []int) (*ModeleAnime, error) {
	noeuds, err := ModeNodes(a.info.tag)
	if err != nil {
		return nil, err
	}
	ma := &ModeleAnime{Mach: mach, Modele: modele, Noeuds: noeuds, influences: map[int][]Influences{}}
	for _, n := range noeuds {
		ma.Noms = append(ma.Noms, NomDuNoeud(n.Name))
	}
	if _, err := ajouteOs(&gltfDoc{}, &ModeleAPeau{Noeuds: noeuds, Noms: ma.Noms}); err != nil {
		return nil, err
	}
	g, err := graphe(noeuds)
	if err != nil {
		return nil, err
	}
	sorte := sorteDe(g)
	ma.Sorte = sorte.sorte
	ma.Graphe = g.ID
	if ma.Clips, err = clipsDuDispositif(g, sorte, noeuds); err != nil {
		return nil, err
	}
	for _, k := range maillages {
		mesh := a.Mesh(k)
		if mesh == nil {
			continue
		}
		inf, err := a.PeauDeSection(k, len(noeuds))
		if err != nil {
			return nil, err
		}
		if len(inf) != len(mesh.Vertices) {
			return nil, fmt.Errorf("section %d : %d influences pour %d sommets", k, len(inf), len(mesh.Vertices))
		}
		ma.influences[k] = inf
	}
	ma.Marqueur = marqueurArme(a.info.tag, len(noeuds))
	if sorte.sorte == "grenade" {
		ma.PrisesGrenade = marqueursPrisesGrenade(noeuds, a.info.tag)
	}
	return ma, nil
}

// marqueursPrisesGrenade rend, pour le modele, les instances de marqueur posees sur un noeud
// enfant direct de la racine du modele (noeud 1, le noeud 0 etant le piestal generique) : les
// prises de la grenade, celles sur lesquelles le jeu pose une grenade. Les autres marqueurs du
// modele (l'anneau, la porte) sont poses sur la racine elle-meme ou ailleurs, et ne sont pas
// des prises.
func marqueursPrisesGrenade(noeuds []Noeud, mode []byte) []MarqueurProp {
	groupes, err := MarqueursDuMode(mode)
	if err != nil {
		return nil
	}
	var out []MarqueurProp
	for _, g := range groupes {
		for _, in := range g.Instances {
			if in.Noeud < 0 || in.Noeud >= len(noeuds) || noeuds[in.Noeud].Parent != 1 {
				continue
			}
			out = append(out, MarqueurProp{Nom: g.Nom, Noeud: in.Noeud, Translation: in.Translation, Rotation: in.Rotation})
		}
	}
	return out
}

// grapheDuDispositif rend le premier graphe que les `Rani` de la machine nomment, dont les os
// couvrent le squelette (pistesDesNoeuds) et qui porte au moins une animation.
func grapheDuDispositif(idx *ModuleIndex, machTag []byte, noeuds []Noeud) (*GrapheAnimation, error) {
	var vus []uint32
	for _, rani := range refsInlineDuGroupe(machTag, idx, GroupeRani) {
		tag, err := idx.Extract(rani)
		if err != nil {
			continue
		}
		for _, id := range refsInlineDuGroupe(tag, idx, GroupeGrapheAnimation) {
			vus = append(vus, id)
			jmad, err := idx.Extract(id)
			if err != nil {
				continue
			}
			g, err := LitGrapheAnimation(id, jmad)
			if err != nil || len(g.Animations) == 0 {
				continue
			}
			if _, err := rangsDesNoeuds(g.Os, noeuds); err == nil {
				return g, nil
			}
		}
	}
	return nil, fmt.Errorf("aucun graphe Rani a clips ne couvre les %d noeuds (graphes vus %08x)", len(noeuds), vus)
}

// clipsDuDispositif decode les clips de la sorte, dans son ordre, poses sur les noeuds ; un clip
// absent du graphe ou illisible est une erreur (le dispositif reste statique).
func clipsDuDispositif(g *GrapheAnimation, sorte sorteProp, noeuds []Noeud) ([]ClipGLB, error) {
	rangs, err := rangsDesNoeuds(g.Os, noeuds)
	if err != nil {
		return nil, err
	}
	var out []ClipGLB
	for _, c := range sorte.clips {
		rang := -1
		for _, a := range g.Animations {
			if a.Nom == c.nom {
				rang = a.Rang
				break
			}
		}
		if rang < 0 {
			return nil, fmt.Errorf("graphe %08x sans le clip %08x (%s)", g.ID, c.nom, c.cle)
		}
		clip, err := g.Decode(rang)
		if err != nil {
			return nil, fmt.Errorf("clip %s : %w", c.cle, err)
		}
		cg := ClipGLB{Nom: c.cle, Clip: poseDeReposSansPiste(pistesDesNoeuds(clip, rangs), noeuds), Cadence: CadenceAnimation(clip.Animation),
			Extras: map[string]any{"clip": c.cle, "nameHash": fmt.Sprintf("%08x", c.nom)}}
		// The clip must write (one key or one key per frame on every track): checked here, so a
		// device that cannot is left static and counted so (PropsAnimes), not dropped at write time.
		if _, err := ecritDonneesAnimation(&gltfDoc{}, &tamponGLB{}, cg); err != nil {
			return nil, fmt.Errorf("clip %s : %w", c.cle, err)
		}
		out = append(out, cg)
	}
	return out, nil
}

// poseDeReposSansPiste rend `c`, ou, quand aucun os n'y a de piste (une pose fixe qui laisse tout
// le modele au repos : le clip `idle` du socle, 2cad18df), le clip d'une image qui pose chaque
// noeud a sa pose de repos. Une animation glTF sans canal n'existe pas, et une vue qui revient a
// ce clip doit remettre les os ou les autres clips les ont laisses.
func poseDeReposSansPiste(c *ClipAnimation, noeuds []Noeud) *ClipAnimation {
	for _, p := range c.Os {
		if len(p.Rotations)+len(p.Translations)+len(p.Echelles) > 0 {
			return c
		}
	}
	out := *c
	out.Os = make([]PisteOs, len(noeuds))
	for k, n := range noeuds {
		out.Os[k] = PisteOs{Rotations: [][4]float64{n.Quat}, Translations: [][3]float64{n.Pos}, Echelles: []float64{n.Scale}}
	}
	return &out
}

// rangsDesNoeuds rend, pour chaque noeud du squelette, le rang de l'os du graphe de meme nom ;
// une erreur quand un noeud ne nomme aucun os, ou que le parent de son os n'est pas celui de son
// noeud (les pistes, locales a leur parent, ne se poseraient pas telles quelles).
func rangsDesNoeuds(os []OsGraphe, noeuds []Noeud) ([]int, error) {
	parNom := make(map[uint32]int, len(os))
	for i, o := range os {
		if _, double := parNom[o.Nom]; !double {
			parNom[o.Nom] = i
		}
	}
	out := make([]int, len(noeuds))
	for k, n := range noeuds {
		b, ok := parNom[n.Name]
		if !ok {
			return nil, fmt.Errorf("noeud %d (%08x) absent des %d os du graphe", k, n.Name, len(os))
		}
		var parentNoeud, parentOs uint32
		if n.Parent >= 0 && n.Parent < len(noeuds) && n.Parent != k {
			parentNoeud = noeuds[n.Parent].Name
		}
		if p := os[b].Parent; p >= 0 && p < len(os) && p != b {
			parentOs = os[p].Nom
		}
		if parentNoeud != parentOs {
			return nil, fmt.Errorf("noeud %d (%08x) : parent %08x, celui de son os %08x", k, n.Name, parentNoeud, parentOs)
		}
		out[k] = b
	}
	return out, nil
}

// pistesDesNoeuds rend le clip `c` (une piste par os du graphe) avec une piste par noeud, celle de
// l'os de rang rangs[k].
func pistesDesNoeuds(c *ClipAnimation, rangs []int) *ClipAnimation {
	out := *c
	out.Os = make([]PisteOs, len(rangs))
	for k, b := range rangs {
		out.Os[k] = c.Os[b]
	}
	return &out
}

// marqueurArme rend la premiere instance du marqueur MarqueurArmeProp liee a un noeud du
// squelette ; nil sans elle.
func marqueurArme(mode []byte, nNoeuds int) *MarqueurProp {
	groupes, err := MarqueursDuMode(mode)
	if err != nil {
		return nil
	}
	for _, g := range groupes {
		if g.Nom != MarqueurArmeProp {
			continue
		}
		for _, in := range g.Instances {
			if in.Noeud >= 0 && in.Noeud < nNoeuds {
				return &MarqueurProp{Nom: g.Nom, Noeud: in.Noeud, Translation: in.Translation, Rotation: in.Rotation}
			}
		}
	}
	return nil
}
