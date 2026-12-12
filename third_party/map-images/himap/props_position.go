// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — props_position.go (LOCAL-CHANGE (infinite-theater-3d)): the Forge device
// machines posed by their device position.
//
// A device machine (`mach`) whose model's animation graph names the action "position" in its mode
// tree (any/any/any/any/position) is posed by the game at its device position: position p in
// [0, 1] holds that clip at p of its length, and the device moves p toward its target at its
// cooked position speed (mach root +0x6dc, positions per second: Recharge's rotor 7adcd834 reads
// 1/45, tournants.go). Such a machine goes out as an animated prop of kind "device" (SortePosition)
// with the one clip "position" and that speed (`positionSpeed`), by this rule for every device
// machine whose sorte is not in sortesProps, never by a list of ids. The CTF Flag Spawn (mach
// f075ae6a, hlmt 707ba004, jmad 45e9c0f0: one 10-frame clip on 8 bones, its clamp petals) is
// one: its parcel script sets position 0 while its flag is home and 1 when the flag is taken.
package himap

import (
	"context"
	"fmt"
	"log/slog"
	"math"
)

// SortePosition : la sorte des dispositifs poses par leur position (props_position.go).
const SortePosition = "device"

// CleClipPosition : la cle sous laquelle le GLB ecrit leur clip de position.
const CleClipPosition = "position"

// machOffVitessePosition : la vitesse de position cuite d'une machine (positions par seconde),
// racine du tag `mach` +0x6dc (tournants.go : 0.0222/s pour le rotor de Recharge, 45 s).
const machOffVitessePosition = 0x6dc

// actionPosition : l'action "position" de l'arbre des modes, sous sa forme `#<StringID>`
// (GrapheAnimation.Cherche), juste que le vocabulaire la nomme ou non.
var actionPosition = fmt.Sprintf("#%08x", NomAnimation("position"))

// VitessePosition rend la vitesse de position cuite (positions par seconde) de la racine `racine`
// d'un tag `mach` ; 0 quand la racine est trop courte ou la valeur pas finie et positive.
func VitessePosition(racine []byte) float64 {
	if len(racine) < machOffVitessePosition+4 {
		return 0
	}
	v := f32(racine, machOffVitessePosition)
	if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
		return 0
	}
	return v
}

// modeleDispositifDe rend le ModeleAnime "device" de la machine `mach` dessinee par le `mode`
// `modele`, nil quand son modele ne nomme pas d'action "position" (la piece reste cuite).
func modeleDispositifDe(ctx context.Context, idx *ModuleIndex, mach uint32, machTag []byte, modele uint32, a *RuntimeGeoAsset, maillages []int) *ModeleAnime {
	var nom uint32
	graphe := func(noeuds []Noeud) (*GrapheAnimation, error) {
		g, n, err := grapheDePosition(idx, machTag, noeuds)
		nom = n
		return g, err
	}
	sorte := func(g *GrapheAnimation) sorteProp {
		return sorteProp{sorte: SortePosition, clips: []clipProp{{nom: nom, cle: CleClipPosition}}}
	}
	ma, err := litModeleAnimeAvec(idx, graphe, sorte, mach, machTag, modele, a, maillages)
	if err != nil {
		slog.DebugContext(ctx, "machine Forge sans position animee", "mach", fmt.Sprintf("%08x", mach), "err", err)
		return nil
	}
	ma.VitessePosition = VitessePosition(racineDuTag(machTag))
	slog.DebugContext(ctx, "dispositif Forge pose par sa position", "mach", fmt.Sprintf("%08x", mach),
		"graphe", fmt.Sprintf("%08x", ma.Graphe), "noeuds", len(ma.Noeuds), "vitesse", ma.VitessePosition)
	return ma
}

// dispositifDuFood rend le ModeleAnime "device" du `mach` que le `food` d'un type Forge saute
// (modeleParSaut) quand ce `mach` est dessine par le `mode` `modele` ; nil sinon, ou pour une
// piece de kit animee par ses propres clips (sortesProps).
func dispositifDuFood(ctx context.Context, idx *ModuleIndex, food []byte, modele uint32, a *RuntimeGeoAsset, maillages []int) *ModeleAnime {
	for _, id := range refsTypeesDuGroupe(food, idx, GroupeMachine) {
		if _, kit := sortesProps[id]; kit {
			continue
		}
		machTag, err := idx.Extract(id)
		if err != nil {
			continue
		}
		if ref, ok := modeleDuHlmt(ctx, idx, machTag); !ok || ref.id != modele {
			continue
		}
		return modeleDispositifDe(ctx, idx, id, machTag, modele, a, maillages)
	}
	return nil
}

// grapheDePosition rend le graphe qui porte l'animation que l'action "position" de l'arbre des
// modes d'un graphe du modele de l'objet designe (ce graphe, ou celui qu'il herite au rang que
// l'entree nomme), dont les os couvrent le squelette, et le nom de cette animation.
func grapheDePosition(idx *ModuleIndex, objet []byte, noeuds []Noeud) (*GrapheAnimation, uint32, error) {
	chemin := [NiveauxModes]string{"*", "*", "*", "*", actionPosition}
	lit := func(id uint32) *GrapheAnimation {
		jmad, err := idx.Extract(id)
		if err != nil {
			return nil
		}
		g, err := LitGrapheAnimation(id, jmad)
		if err != nil {
			return nil
		}
		return g
	}
	var vus []uint32
	for _, h := range refsInlineDuGroupe(objet, idx, GroupeHlmt) {
		hlmt, err := idx.Extract(h)
		if err != nil {
			continue
		}
		for _, id := range refsInlineDuGroupe(hlmt, idx, GroupeGrapheAnimation) {
			vus = append(vus, id)
			g := lit(id)
			if g == nil {
				continue
			}
			for _, e := range g.Cherche(chemin) {
				cible := g
				if e.Graphe != grapheLocal {
					if e.Graphe < 0 || e.Graphe >= len(g.Parents) {
						continue
					}
					if cible = lit(g.Parents[e.Graphe]); cible == nil {
						continue
					}
				}
				for _, an := range cible.Animations {
					if an.Rang != e.Animation {
						continue
					}
					if _, err := rangsDesNoeuds(cible.Os, noeuds); err == nil {
						return cible, an.Nom, nil
					}
				}
			}
		}
	}
	return nil, 0, fmt.Errorf("no model graph names a position action over the %d nodes (graphs seen %08x)", len(noeuds), vus)
}
