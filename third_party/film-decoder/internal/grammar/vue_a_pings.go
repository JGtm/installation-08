package grammar

// vue_a_pings.go — LE MESSAGE `PlayerCalloutRequest` (genre 120) DE LA VUE A, LU AVEC SES VALEURS.
// LOCAL-CHANGE (infinite-theater-3d) : jusqu'ici lu par [chargeAppelDeJoueur] (vue_a_charges.go)
// seulement pour rester aligne, puis jete en entier. Decode de la Library (e44ea03,
// docs/research/hud-pings-nameplates.md § 1): c'est le ping-wheel callout, `FUN_142f163e0`. Ce
// fichier range la valeur dequantifiee de la position sur le lecteur et assemble le message publie
// ([lecture.MessagePlayerCallout]) ; la lecture de la vue A le recueille ([lireLaVueA]).
//
// CE QUE CE LOT NE DECIDE PAS, ET QUE PERSONNE N'A ENCORE ETABLI : lequel des trois references de
// message est le pingeur, lequel (s'il y en a un) est la cible marquee, ce qu'encode le R(5), et
// ce que nomment les deux listes comptees. Tout est publie TEL QUE LU, dans l'ordre du message, et
// le document de rejeu (replay/document_pings.go) ne relabelise rien non plus.

import (
	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
	"github.com/JGtm/halo-infinite-film-decoder/internal/profile"
)

// dequantCalloutPosition dequantifie la position que [chargeAppelDeJoueur] vient de lire (`pos`)
// et la range sur `br.calloutLu`.
//
// MEMES BORNES QUE [dequantDetonationPosition] (vue_a_detonations.go), pour la meme raison : la
// table DEFAUT du build quand la porte est posee (`pos.idx < 0`), celle que les tables installees
// sur le lecteur donnent pour l'index sinon (`pos.idx >= 0`). CE message lit sa position avec
// [lireE494] (les tables DU PROFIL, `br.tablesDuProfil()` — pas `br.vueA.positions`, qui sert aux
// messages d'arme/projectile) : c'est donc `br.tablesDuProfil()` qui resout la ligne de l'index
// ici, et non la table de la region jouee. Un index sans ligne ([positionQuantifiee.sansLigne]) ne
// porte aucun quantum. Une lecture en PLEINE PRECISION (`pos.brute`) ne porte aucun quantum a
// deplacer : rien n'est range, [lecture.CalloutPositionLue] reste a 0.
func dequantCalloutPosition(br *Lecteur, pos positionQuantifiee) {
	x, y, z, ok := dequantPositionDeMessage(br, pos)
	if !ok {
		return
	}
	br.calloutLu.X, br.calloutLu.Y, br.calloutLu.Z = x, y, z
	br.calloutLu.Drapeaux |= lecture.CalloutPositionLue
}

// dequantPositionDeMessage dequantizes a message's level-0x10 position as [dequantCalloutPosition]
// does; false for a full-precision read or an index without a row (no quantum to place).
// LOCAL-CHANGE (infinite-theater-3d): extracted so a game event's position property reads the same way.
func dequantPositionDeMessage(br *Lecteur, pos positionQuantifiee) (x, y, z float32, ok bool) {
	return dequantPositionDeMessageSur(pos, br.tablesDuProfil())
}

// dequantPositionDeMessageSur dequantizes `pos` with the rows of the tables it was read with.
func dequantPositionDeMessageSur(pos positionQuantifiee, tables tablesDePosition) (x, y, z float32, ok bool) {
	if pos.brute || pos.sansLigne {
		return 0, 0, 0, false
	}
	rng := profile.QuantRangeParDefautDuBuild()
	if pos.idx >= 0 {
		l, _ := tables.ligneDeLIndex(pos.idx) // lu : lireE524Sur n'a pas refuse l'index
		rng = vec3RangeDeBornes(l.bornes)
	}
	lay := profile.I0Layout{AxisW: pos.w}
	return DequantBipedAxis(uint32(pos.q[0]), 0, lay, rng), DequantBipedAxis(uint32(pos.q[1]), 1, lay, rng), DequantBipedAxis(uint32(pos.q[2]), 2, lay, rng), true
}

// messageAppelDeJoueur assemble le message `PlayerCalloutRequest` que la lecture de la vue A vient
// de lire : sa position et son R(5) (deja ranges sur le lecteur par [chargeAppelDeJoueur] /
// [dequantCalloutPosition]), et ses trois references de message (domaines 8, 8, 7, dans l'ordre
// lu par [lireUnMessage] avant la charge).
func messageAppelDeJoueur(br *Lecteur, debut int) lecture.MessagePlayerCallout {
	m := br.calloutLu
	m.Debut = uint32(debut) //nolint:gosec // position dans un payload
	for i, d := range [3]uint8{lecture.CalloutRef0, lecture.CalloutRef1, lecture.CalloutRef2} {
		if r := br.refsDuMessage[i]; r.presente {
			m.Ref[i], m.RefGen[i] = uint16(r.index), uint8(r.gen) //nolint:gosec // index 13 bits ; generation 2 bits
			m.Drapeaux |= d
		}
	}
	return m
}
