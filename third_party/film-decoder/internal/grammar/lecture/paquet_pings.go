// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d): new file, the message types the local reads of the A view
// added (pings, genre 120; game events, genre 82), moved out of paquet.go to keep it under its size cap.
package lecture

// MessagePlayerCallout est un message `PlayerCalloutRequest` (genre 120, lecteur `FUN_142f163e0`,
// [chargeAppelDeJoueur]) de la vue A : le ping-wheel callout request (grammar/vue_a_pings.go).
// LOCAL-CHANGE (infinite-theater-3d) : le message etait lu jusqu'ici pour rester aligne, puis jete
// en entier (aucun des champs ci-dessous n'existait, aucun n'etait publie).
//
// CE QUE LA FORME ETABLIT (Library e44ea03, docs/research/hud-pings-nameplates.md § 1.2) :
// trois references de message OPTIONNELLES (domaines 8, 8, 7, dans l'ordre lu), un champ `R(5)`,
// une position quantifiee au MEME niveau (0x10) que les positions de biped, et deux listes
// comptees de references a largeur variable.
//
// CE QUE LA FORME N'ETABLIT PAS, ET QUE CE TYPE NE DECIDE PAS : lequel des trois Ref est le
// pingeur et lequel (s'il y en a un) est la cible marquee ; ce que l'enum R5 encode (plain
// location vs. variantes "ennemi repere" du ping-wheel) ; ce que nomment List1 et List2
// (destinataires ? entites marquees supplementaires ? autre chose). Rien de cela ne survit dans la
// grammaire portee — c'est pourquoi ce type publie les trois references et les deux listes TELLES
// QUE LUES, dans l'ordre du message, et jamais relabelisees "pinger"/"target". Un futur
// recoupement par position de joueur par trame (Library 88c15e0) doit trancher ce que ce type ne
// tranche pas.
//
// Contrairement a [MessageDeKill], [MessageDePoussee] et [MessageDeDetonation], ce type n'est PAS
// gele par `tailles_test.go` : il porte deux listes de longueur variable (List1/List2), pas
// seulement des champs de taille fixe.
type MessagePlayerCallout struct {
	// Debut est le premier bit du message : le bit de continuation qui l'annonce.
	Debut uint32
	// R5 est le champ `R(5)` brut lu en tete de charge (`FUN_1424e2f20`), 0-31. INFERRED
	// (hud-pings-nameplates.md § 1.2) : vraisemblablement un rang du ping-wheel ; non decode.
	R5 uint8
	// X, Y, Z est la position du ping, dequantifiee au niveau 0x10 (repere monde) ; valide
	// seulement si Drapeaux&CalloutPositionLue.
	X, Y, Z float32
	// Ref sont les trois references de message, dans l'ordre lu (domaines 8, 8, 7) ; RefGen
	// leurs generations (2 bits). Valide par bit : Drapeaux&(CalloutRef0|CalloutRef1|CalloutRef2).
	// RIEN NE NOMME CES SLOTS "pingeur" OU "cible" : voir le commentaire du type.
	Ref    [3]uint16
	RefGen [3]uint8
	// List1 est la premiere liste comptee (categorie var-width 1, sonde) ; List2 la seconde
	// (categorie 0). Ce qu'elles nomment n'est pas etabli ; nil quand la liste est vide (R(4) a 0).
	List1, List2 []CalloutRef
	// Drapeaux : [CalloutRef0], [CalloutRef1], [CalloutRef2], [CalloutPositionLue].
	Drapeaux uint8
}

// CalloutRef est une entree d'une liste comptee d'un [MessagePlayerCallout] : l'index var-width
// brut de la reference (`FUN_1406d3140`) et sa queue de generation (2 bits) — non dequantifies,
// sans base, publies tels que le flux les porte.
type CalloutRef struct {
	Index uint64
	Gen   uint64
}

// Les drapeaux d'un [MessagePlayerCallout].
const (
	// CalloutRef0, CalloutRef1, CalloutRef2 : la porte de la reference de message correspondante
	// (indices 0, 1, 2 de Ref/RefGen) est ouverte.
	CalloutRef0 uint8 = 1 << iota
	CalloutRef1
	CalloutRef2
	// CalloutPositionLue : la position a ete lue ET dequantifiee.
	CalloutPositionLue
)

// EvenementCourt is one `PlayerGameEventSmall` (genre 82) as read. LOCAL-CHANGE
// (infinite-theater-3d).
type EvenementCourt struct {
	// Type is the leading `R(32)`: the event's rank in the match's event table (build-specific).
	Type uint32
	// Texte is the text bag's name (the feed line's string id) and Present its gate.
	Texte        uint32
	TextePresent bool
	// Entrees are the text bag's slots: sub-type and value (a participant index for sub-type 1).
	Entrees []EntreeDEvenement
	// Proprietes are the property bag's entries.
	Proprietes []ProprieteDEvenement
	// Destinataires is the `32 x R(1)` recipients mask, first bit read = participant 0.
	Destinataires uint32
}

// EntreeDEvenement is one slot of an event's text bag.
type EntreeDEvenement struct {
	SousType uint8
	Valeur   uint64
	AValeur  bool
}

// ProprieteDEvenement is one entry of an event's property bag: its name (a string id), its tag,
// the 32-bit value of tags 1, 2, 3 and 6, and the dequantized world position of a position tag.
type ProprieteDEvenement struct {
	Nom     uint32
	Tag     uint8
	Valeur  uint32
	X, Y, Z float32
	// Position says X, Y, Z were read and dequantized.
	Position bool
}
