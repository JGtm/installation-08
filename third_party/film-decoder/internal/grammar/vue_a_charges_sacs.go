package grammar

// vue_a_charges_sacs.go — LES CHARGES A SAC DE PROPRIETES NOMMEES DE LA VUE A (lot LN de la
// campagne de grammaire) : `PlayerGameEventSmall` (genre 82).
//
// Le sac principal est `FUN_14080b1b8` : `n = R(3)`, puis `n` fois un nom `R(32)` et une valeur
// etiquetee (`FUN_14080ef08` : etiquette `R(3)`, puis `FUN_14080eff0`). Le sous-sac est
// `FUN_14080b034`, porte une seule fois dans le depot ([consumeSacTexte]).

import "github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"

// largeurEtiquetteDePropriete est le `R(3)` de `FUN_14080ef08` et le compte `R(3)` de
// `FUN_14080b1b8`.
const largeurEtiquetteDePropriete = 3

// longueurChaineDePropriete est le quatrieme argument `0x10` de `FUN_1407cbc24` a l etiquette 5.
const longueurChaineDePropriete = 16

// chargeEvenementJoueurCourt porte `FUN_14080add8` (`PlayerGameEventSmall`) : `FUN_14080b30c`
// (initialisation, aucun bit), `FUN_14080ae70` (R(32), R(8), le sac, le sous-sac), puis
// `FUN_14080ae28` (32 x R(1), le masque des destinataires). Un message dont le sous-sac nomme un
// couple ([coupleDuSacTexte]) est range sur le lecteur ([Lecteur.filLu]), que la lecture de la vue A
// recueille.
func chargeEvenementJoueurCourt(br *Lecteur) bool {
	br.filACouple = false
	e, ok := lireEnTeteDEvenementDeJeu(br, largeurCompteSacCourt)
	if !ok {
		return false
	}
	masque := uint32(br.ReadBits(ParticipantsDuFil)) //nolint:gosec // R(32)
	br.evenementLu = evenementCourt(e, masque, br.proprietesLues)
	if tueur, victime, couple := coupleDuSacTexte(e.texte); couple {
		br.filLu = lecture.EvenementDeFil{Type: e.typ, Destinataires: masque, Tueur: tueur, Victime: victime}
		br.filACouple = true
	}
	return true
}

// GenreEvenementJoueurCourt est le genre du message `PlayerGameEventSmall` de la vue A.
const GenreEvenementJoueurCourt = 82

// ParticipantsDuFil est le nombre de `R(1)` de `FUN_14080ae28` : un par participant que le masque des
// destinataires peut designer.
const ParticipantsDuFil = 32

// DestineA dit que le participant `i` (0 <= i < 32) est un destinataire du message `e` : le premier
// `R(1)` du masque, le bit le plus fort de [lecture.EvenementDeFil.Destinataires], designe le
// participant 0.
func DestineA(e lecture.EvenementDeFil, i int) bool {
	return i >= 0 && i < ParticipantsDuFil &&
		e.Destinataires&(1<<uint(ParticipantsDuFil-1-i)) != 0
}

// emplacementsDUnCouple : un sac texte qui nomme un couple porte deux emplacements participant.
const emplacementsDUnCouple = 2

// coupleDuSacTexte rend les deux participants d un sac texte qui en porte exactement deux, tous deux
// presents (sous-type 1, porte a 0) : le couple (tueur, victime) dans l ordre de l ecriture. Faux
// pour tout autre sac.
func coupleDuSacTexte(sac sacTexte) (tueur, victime int8, ok bool) {
	en := sac.Entrees
	if !sac.Present || len(en) != emplacementsDUnCouple {
		return 0, 0, false
	}
	for _, e := range en {
		if e.SousType != sacTexteParticipant || !e.AValeur {
			return 0, 0, false
		}
	}
	return int8(en[0].Valeur), int8(en[1].Valeur), true //nolint:gosec // indice R(5)
}

// lireSacDeProprietes porte `FUN_14080b1b8` (compte sur `largeurCompte` = 3 bits) et `FUN_142efb634`
// (4 bits, dont l element est `FUN_140f8d4d0` : le meme nom puis `FUN_14080ef08`).
//
// LOCAL-CHANGE (infinite-theater-3d): each property is kept on `br.proprietesLues` (its name, tag,
// 32-bit value or dequantized position) instead of skipped; not one bit more or less is read.
func lireSacDeProprietes(br *Lecteur, largeurCompte uint) bool {
	n := br.ReadBits(largeurCompte)
	br.proprietesLues = br.proprietesLues[:0]
	for range n {
		p := lecture.ProprieteDEvenement{Nom: uint32(br.ReadBits(32))} //nolint:gosec // FUN_14080dec4 « property-name »
		etiquette := br.ReadBits(largeurEtiquetteDePropriete)
		p.Tag = uint8(etiquette) //nolint:gosec // R(3)
		if !lireValeurDeProprieteGardee(br, etiquette, &p) {
			return false
		}
		br.proprietesLues = append(br.proprietesLues, p)
	}
	return true
}

// lireValeurDeProprieteGardee reads a property's value as [lireValeurDePropriete] does, keeping
// the 32-bit value (tags 1, 2, 3, 6) and the dequantized position (the default tag) on `p`.
// LOCAL-CHANGE (infinite-theater-3d).
func lireValeurDeProprieteGardee(br *Lecteur, etiquette uint64, p *lecture.ProprieteDEvenement) bool {
	switch etiquette {
	case 1, 2, 3, 6:
		p.Valeur = uint32(br.ReadBits(32)) //nolint:gosec // R(32)
		return true
	case 0, 4, 5:
		return lireValeurDePropriete(br, etiquette)
	}
	// The played region's tables, as the detonations read theirs (vue_a_charges_armes.go): with the
	// profile's, f5454b2a's pings landed 20 units above the floor (2026-11-27).
	pos, _ := lireE494Sur(br, niveauPosition, br.vueA.positions)
	p.X, p.Y, p.Z, p.Position = dequantPositionDeMessageSur(pos, br.vueA.positions)
	return true
}

// evenementCourt is the read `PlayerGameEventSmall`: its header, text bag, properties and
// recipients. LOCAL-CHANGE (infinite-theater-3d).
func evenementCourt(e enTeteDEvenementDeJeu, masque uint32, props []lecture.ProprieteDEvenement) lecture.EvenementCourt {
	out := lecture.EvenementCourt{
		Type: e.typ, Texte: uint32(e.texte.Nom), TextePresent: e.texte.Present, Destinataires: masque, //nolint:gosec // R(32)
		Proprietes: append([]lecture.ProprieteDEvenement(nil), props...),
	}
	for _, en := range e.texte.Entrees {
		out.Entrees = append(out.Entrees, lecture.EntreeDEvenement{SousType: uint8(en.SousType), Valeur: en.Valeur, AValeur: en.AValeur}) //nolint:gosec // R(3)
	}
	return out
}

// lireValeurDePropriete porte `FUN_14080eff0` : la valeur d une propriete selon son etiquette.
func lireValeurDePropriete(br *Lecteur, etiquette uint64) bool {
	switch etiquette {
	case 0: // rien n est lu
	case 1, 2, 3, 6: // FUN_140f2734c, FUN_14080dec4 « string-id-value », FUN_14080f0c4, FUN_140f04e28
		br.Skip(32)
	case 4:
		br.Skip(1) // FUN_1406cf008
	case 5:
		return lireChaine(br, longueurChaineDePropriete)
	default: // FUN_140f04f18 : FUN_14076f91c ? R(96) : FUN_14076e524(..., 0x10)
		lireE494(br, niveauPosition)
	}
	return true
}

// lireChaine porte `FUN_1407cbc24(flux, 0, dst, n)` : des octets R(8) jusqu au premier nul, `n` au
// plus. `n` octets sans nul levent l erreur du flux (`flux + 0x24 = 1`) : la lecture est alors
// refusee.
func lireChaine(br *Lecteur, n int) bool {
	for range n {
		if br.ReadBits(8) == 0 {
			return true
		}
	}
	return false
}

// Les largeurs du compte du sac principal : `FUN_14080b1b8` (evenements courts) et
// `FUN_142efb634` (evenements longs).
const (
	largeurCompteSacCourt uint = 3
	largeurCompteSacLong  uint = 4
)

// enTeteDEvenementDeJeu est ce que [lireEnTeteDEvenementDeJeu] rend : le `R(32)` de tete et le
// sous-sac.
type enTeteDEvenementDeJeu struct {
	typ   uint32
	texte sacTexte
}

// lireEnTeteDEvenementDeJeu porte `FUN_14080ae70` (sac court) et `FUN_142efb480` (sac long) :
// R(32), R(8), le sac principal, puis le sous-sac `FUN_14080b034`.
func lireEnTeteDEvenementDeJeu(br *Lecteur, largeurCompte uint) (enTeteDEvenementDeJeu, bool) {
	var e enTeteDEvenementDeJeu
	e.typ = uint32(br.ReadBits(32)) //nolint:gosec // R(32)
	br.Skip(8)
	if !lireSacDeProprietes(br, largeurCompte) {
		return e, false
	}
	e.texte = consumeSacTexte(br)
	return e, true
}

// largeurQueueDEquipe est le R(9) de `FUN_140f58324`, la queue des evenements d equipe.
const largeurQueueDEquipe = 9

// chargeEvenementJoueur porte `FUN_142f164f4` (`PlayerGameEvent`) : `FUN_142efe2c4`
// (initialisation, aucun bit), `FUN_142efb480`, puis `FUN_14080ae28` (32 x R(1)).
func chargeEvenementJoueur(br *Lecteur) bool {
	if _, ok := lireEnTeteDEvenementDeJeu(br, largeurCompteSacLong); !ok {
		return false
	}
	br.Skip(32)
	return true
}

// chargeEvenementDEquipe porte `FUN_142f1686c` (`TeamGameEvent`) : `FUN_142efb480` puis
// `FUN_140f58324`.
func chargeEvenementDEquipe(br *Lecteur) bool {
	if _, ok := lireEnTeteDEvenementDeJeu(br, largeurCompteSacLong); !ok {
		return false
	}
	br.Skip(largeurQueueDEquipe)
	return true
}

// chargeEvenementDEquipeCourt porte `FUN_142f16818` (`TeamGameEventSmall`) : `FUN_14080ae70` puis
// `FUN_140f58324`.
func chargeEvenementDEquipeCourt(br *Lecteur) bool {
	if _, ok := lireEnTeteDEvenementDeJeu(br, largeurCompteSacCourt); !ok {
		return false
	}
	br.Skip(largeurQueueDEquipe)
	return true
}

// largeurTexteDeDebogage et longueurChaineDeDebogage sont les immediats de `FUN_142eebf1c`
// (`ShowDebugText`) : `FUN_1406d676c(..., 0x280)` et `FUN_1407cbc24(..., 0x60)`.
const (
	largeurTexteDeDebogage   = 0x280
	longueurChaineDeDebogage = 0x60
)

// chargeTexteDeDebogage porte `FUN_142eebf1c` : R(32), R(0x280), puis une chaine de 0x60 octets
// au plus ([lireChaine]).
func chargeTexteDeDebogage(br *Lecteur) bool {
	br.Skip(32 + largeurTexteDeDebogage)
	return lireChaine(br, longueurChaineDeDebogage)
}

// chargeDEvenementDeJeu rend le lecteur de charge d un evenement de jeu porte ici ; nil sinon.
func chargeDEvenementDeJeu(genre int) func(*Lecteur) bool {
	switch genre {
	case 16:
		return chargeTexteDeDebogage
	case 81:
		return chargeEvenementJoueur
	case GenreEvenementJoueurCourt:
		return chargeEvenementJoueurCourt
	case 83:
		return chargeEvenementDEquipe
	case 84:
		return chargeEvenementDEquipeCourt
	}
	return nil
}
