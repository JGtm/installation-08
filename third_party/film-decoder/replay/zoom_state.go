package replay

// zoom_state.go — LA RECONSTRUCTION DE L'ETAT DE LUNETTE, ET POURQUOI ELLE NE REPOSE PAS SUR
// LES SEULS EVENEMENTS DE SORTIE.
//
// # L'OBJECTION QUI A FAIT CE FICHIER
//
// Reconstruire « a la lunette » en appariant chaque entree a sa sortie suppose qu'on lit TOUTES
// les sorties. Or on dezoome de beaucoup de facons : en mourant, en subissant des degats, en
// changeant d'arme, en lancant une grenade. Faire dependre l'etat de la capture exhaustive de
// tous ces evenements est fragile par construction — un decodeur qui n'a qu'une seule source de
// fermeture se trompe des qu'elle manque.
//
// MESURE QUI LA FONDE (film de reference, instrument `TestViseeZoomEntreesOrphelines`) :
// 180 entrees, 144 sorties lues, 139 periodes completes. Sur les 41 entrees orphelines, celles
// dont le joueur MEURT vite sont trois a cinq fois surrepresentees (32 % a moins de 5 s contre
// 10 % pour les entrees normalement fermees) : la mort explique environ un tiers des sorties
// manquantes, et les deux tiers restants vivent ailleurs dans le flux — vraisemblablement en
// deuxieme position d'une liste d'evenements, dans le paquet du degat qui force le dezoom.
//
// # LE MODELE RETENU : PLUSIEURS CAUSES DE FERMETURE, PAR ORDRE DE FIABILITE
//
//  1. L'EVENEMENT DE SORTIE, quand il est lu. Seule source qui donne l'instant EXACT.
//  2. LA FIN DE VIE DU SLOT. Un joueur mort n'est plus a la lunette, et sa trajectoire s'arrete :
//     l'information est deja dans le document, elle ne coute rien et elle est certaine.
//  3. UNE NOUVELLE ENTREE du meme slot. Le moteur ne peut pas entrer deux fois sans etre sorti :
//     la periode precedente est donc close, meme si on n'a pas lu quand.
//  4. LE PLAFOND DE MAINTIEN, en dernier recours. Il ne ferme rien : il fait CESSER D'AFFIRMER.
//
// LOCAL-CHANGE (infinite-theater-3d, 2026-12-27): A FIFTH CAUSE, THE HIT. The two thirds of the missing
// exits that death does not explain are not elsewhere in the stream: the film never writes the exit of a
// scope a hit takes. zoom_descope.go implies it at the hit, by the game's own rule. A SIXTH, THE CHANGE OF
// GUN (2026-12-28): it clears the zoom without a message too, and is implied the same way.
//
// Aucune de ces causes n'invente d'etat. Les trois premieres sont des faits ; la quatrieme est
// un aveu d'ignorance borne dans le temps, ce qui est le bon defaut quand la donnee manque.
//
// # CE QUE CE MODELE NE PRETEND PAS
//
// Il ne simule pas la logique de jeu. Si le moteur dezoome un joueur pour une raison qu'aucun
// evenement lu ne porte, et qui ne coincide ni avec sa mort ni avec une entree suivante, la
// periode restera ouverte jusqu'au plafond — trop longue de quelques secondes, jamais de
// plusieurs vies. La correction definitive n'est pas ici : c'est la marche de la liste
// d'evenements ENTIERE, qui rendra le plafond inutile (cf. PLAN_PERCER_TRAME_FILM_2026-08-30.md).

import (
	"slices"
	"sort"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
)

// zoomPeriode est un intervalle « a la lunette » reconstruit pour un slot, en microsecondes.
type zoomPeriode struct {
	debut, fin uint64
	niveau     int
}

// buildScopedLookup reconstruit les periodes de lunette et rend la fonction de consultation
// posee dans `Options.Scoped` : pour un slot et un instant, le palier en vigueur (0 = pas a la
// lunette).
//
// `lives` fournit la cause de fermeture n°2 (la fin de vie). Il peut etre vide : le modele
// degrade alors proprement sur les trois autres causes.
//
// LOCAL-CHANGE (infinite-theater-3d, 2026-12-27): `hits` are the hits that take the scope (nil: none
// known), the cause the film never writes (zoom_descope.go).
func buildScopedLookup(
	evts []grammar.ZoomEvent, lives []lifeSpan, hits descopeHits, holdUS uint64,
) func(uint32, uint64) int {
	fins := finsDeVieParSlot(lives)
	lues := map[uint32][]grammar.ZoomEvent{}
	for _, e := range evts {
		lues[e.Slot] = append(lues[e.Slot], e)
	}
	parSlot := map[uint32][]zoomPeriode{}
	for slot, es := range lues {
		ps := periodesDuSlot(es, fins[slot], hits, holdUS)
		trierPeriodesDeLunette(ps)
		parSlot[slot] = ps
	}
	return func(slot uint32, ts uint64) int {
		ps := parSlot[slot]
		i := sort.Search(len(ps), func(i int) bool { return ps[i].fin >= ts })
		if i < len(ps) && ts >= ps[i].debut {
			return ps[i].niveau
		}
		return 0
	}
}

// periodesDuSlot closes each scope-in of one slot by the first cause that ends it.
//
// LOCAL-CHANGE (infinite-theater-3d, 2026-12-27): the loop of buildScopedLookup, one slot at a time, so
// that a span sees the message after it; the hit joins the causes, and its echo is dropped. A scope-in the
// film writes twice on one tick is one scope-in: the first copy, with no later message to end it, ran to the
// hold cap through the exit the second one reads.
func periodesDuSlot(es []grammar.ZoomEvent, fins []uint64, hits descopeHits, holdUS uint64) []zoomPeriode {
	var out []zoomPeriode
	var pris uint64 // the last hit that took the scope, 0 for none
	for i, e := range es {
		if !e.Scoped() {
			continue
		}
		if i+1 < len(es) && es[i+1].TimestampUS == e.TimestampUS {
			continue // the last message of a tick stands: some films write one scope-in twice
		}
		var suivant uint64
		sortie, monte := false, false // a read exit; a higher level, which may be a step up or a new scope-in
		if i+1 < len(es) {
			n := es[i+1]
			suivant, sortie, monte = n.TimestampUS, !n.Scoped(), n.Level > e.Level
		}
		finDeVie := finApres(fins, e.TimestampUS)
		fin := suivant // cause 1 : l'evenement de sortie, l'instant exact
		if !sortie {   // causes 2, 3 et 4
			fin = borneFin(e.TimestampUS, suivant, finDeVie, holdUS)
		}
		touche := pris
		if !sortie { // the hit: a read exit says the scope was still up
			quittee := suivant != 0 && !monte && (finDeVie == 0 || suivant <= finDeVie)
			if h, ok := hits.first(e.Slot, e.TimestampUS, suivant, quittee); ok && h.ts <= fin {
				ts := h.ts
				fin = ts - 1 // out on the hit's own tick
				if !h.change {
					pris = ts
				}
				if n := len(out); n > 0 && ts == e.TimestampUS && out[n-1].fin >= ts {
					out[n-1].fin = ts - 1 // the scope-in is lost at once: the span before it ends there too
				}
			}
		}
		echo := touche != 0 && e.TimestampUS-touche <= scopeEchoUS && fin <= e.TimestampUS+scopeEchoUS
		if fin > e.TimestampUS && !echo {
			out = append(out, zoomPeriode{debut: e.TimestampUS, fin: fin, niveau: e.Level})
		}
	}
	return out
}

// borneFin choisit la fin d'une periode restee ouverte : la plus PROCHE des bornes disponibles —
// la cause suivante lue (`suivant`, 0 si aucune), la fin de vie du slot (`finDeVie`, 0 si
// inconnue), et le plafond. Prendre la plus proche, c'est refuser d'affirmer au-dela de ce que
// la premiere cause connue autorise.
func borneFin(debut, suivant, finDeVie, holdUS uint64) uint64 {
	fin := debut + holdUS
	if suivant > debut && suivant < fin {
		fin = suivant
	}
	if finDeVie > debut && finDeVie < fin {
		fin = finDeVie
	}
	return fin
}

// finsDeVieParSlot rend, par slot, les fins de vie TRIEES. Un slot est reutilise apres
// reapparition : garder une seule fin melangerait deux vies, d'ou la liste.
func finsDeVieParSlot(lives []lifeSpan) map[uint32][]uint64 {
	out := map[uint32][]uint64{}
	for _, l := range lives {
		out[l.slot] = append(out[l.slot], uint64(l.to))
	}
	for s, fs := range out {
		slices.Sort(fs)
		out[s] = fs
	}
	return out
}

// finApres rend la premiere fin de vie a partir de `ts`, ou 0 si aucune — c'est la fin de la vie
// EN COURS a cet instant, la seule qui puisse fermer une periode ouverte alors.
func finApres(fins []uint64, ts uint64) uint64 {
	i := sort.Search(len(fins), func(i int) bool { return fins[i] >= ts })
	if i < len(fins) {
		return fins[i]
	}
	return 0
}
