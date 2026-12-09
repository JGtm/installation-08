// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d): the pings read from their game events (pings.go).
package grammar

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
)

// masqueDe is the recipients mask sending to participant `i` alone.
func masqueDe(i int) uint32 { return 1 << uint(ParticipantsDuFil-1-i) }

func lignePing(texte uint32, pinger int, lieu uint64, ennemi bool, a int) lecture.EvenementCourt {
	en := []lecture.EntreeDEvenement{{SousType: pingSlotJoueur, Valeur: uint64(pinger), AValeur: true}}
	if ennemi {
		en = append(en, lecture.EntreeDEvenement{SousType: pingSlotGenre, Valeur: 2, AValeur: true})
	}
	en = append(en, lecture.EntreeDEvenement{SousType: pingSlotLieu, Valeur: lieu, AValeur: true})
	return lecture.EvenementCourt{Type: 372, Texte: texte, TextePresent: true, Entrees: en, Destinataires: masqueDe(a)}
}

func marqueurPing(a int, x float32) lecture.EvenementCourt {
	return lecture.EvenementCourt{Type: 385, Destinataires: masqueDe(a), Proprietes: []lecture.ProprieteDEvenement{
		{Nom: pingProprieteProprietaire, Tag: 6, Valeur: 0x40000201},
		{Nom: pingProprietePosition, Tag: 7, X: x, Y: 2, Z: 3, Position: true},
	}}
}

// TestPingsDesEvenements: one ping per feed line sent to its own pinger, with that recipient's
// marker; the teammates' copies, other texts and a feed line without its pinger are not pings.
func TestPingsDesEvenements(t *testing.T) {
	p := &lecture.Paquet{TS: 42}
	p.VueA.Evenements = []lecture.EvenementCourt{
		lignePing(pingTexteEnnemi, 3, 0xad65f45c, true, 3), // the pinger's own line
		marqueurPing(3, 10), // its marker
		lignePing(pingTexteEnnemi, 3, 0xad65f45c, true, 5), // a teammate's copy
		marqueurPing(5, 10),                                                    // the teammate's marker
		lignePing(0x12345678, 1, 7, false, 1),                                  // another text
		lignePing(pingTexteLieu, 6, 0x5117c8ef, false, 6),                      // a location ping, no marker
		{Texte: pingTexteLieu, TextePresent: true, Destinataires: masqueDe(2)}, // no pinger slot
	}
	c := &canalDesPings{}
	c.pingsDesEvenements(p)
	if len(c.out) != 2 || c.st.Events != 2 || c.st.WithPosition != 1 {
		t.Fatalf("pings %d events %d withPosition %d, want 2 2 1: %+v", len(c.out), c.st.Events, c.st.WithPosition, c.out)
	}
	e := c.out[0]
	if !e.FromEvent || e.Pinger != 3 || !e.Enemy || !e.HasKind || e.Kind != 2 || e.Location != 0xad65f45c || !e.HasPosition || e.X != 10 || e.TimestampUS != 42 {
		t.Fatalf("enemy ping %+v", e)
	}
	l := c.out[1]
	if l.Pinger != 6 || l.Enemy || l.HasKind || l.HasPosition || l.Location != 0x5117c8ef || l.Text != pingTexteLieu {
		t.Fatalf("location ping %+v", l)
	}
}
