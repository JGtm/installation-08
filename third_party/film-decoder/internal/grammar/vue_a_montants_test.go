// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package grammar

// LOCAL-CHANGE (infinite-theater-3d, 2026-12-27): `damage_aftermath` keeps its two amounts (R(5) of
// `FUN_1424cd17c`, R(5) of `FUN_1424cd150`) and the bit that makes them negative.

import (
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar/lecture"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// degatsAvecMontants writes a `damage_aftermath` charge with the amounts `a` and `b`, a hit part and a
// modifier, and returns it with the bit where its reading ends.
func degatsAvecMontants(a, b, negatifs uint64) (*Lecteur, int) {
	var w bitWriter
	w.bit(0)           // FUN_14080d69c: no source
	w.bit(1)           // FUN_1407f2058: sentinel
	w.bits(0, 0x13)    // FUN_14076dc04
	w.bit(0)           // [+0x20]
	w.bits(0xFFFF, 16) // three FUN_1406d84b4, all ones: they are not the amounts
	w.bit(0)           // R(1) of the cold block
	w.bits(0, 15)      // fifteen R(1), the last at 0
	w.bits(0, 1+3)     // bit 19, R(3)
	w.bits(a, 5)       // FUN_1424cd17c
	w.bits(b, 5)       // FUN_1424cd150
	w.bit(negatifs)    // both times -1
	w.bits(3, 4)       // FUN_1407f1f24: the hit part
	w.bit(1)           // FUN_1407f1e4c: no node
	w.bits(0, 4)       // [+0x58] = 0
	w.bit(0)           // FUN_141015740 absent
	w.bits(1, 4)       // FUN_1406d310c(10): Headshot
	w.bit(0)           // no victim
	fin := w.n
	w.bits(0x7f, 7)
	return LecteurSur(w.buf), fin
}

// TestADamageKeepsItsAmounts: the amounts and their sign reach the published message beside the hit part,
// the modifier and the generations, and only an amount above 0 took something off.
func TestADamageKeepsItsAmounts(t *testing.T) {
	for _, c := range []struct {
		a, b    uint8
		neg     uint64
		nothing bool
	}{
		{0, 0, 0, true}, {1, 0, 0, false}, {0, 1, 0, false}, {31, 31, 0, false}, {17, 9, 0, false},
		{5, 0, 1, true}, {0, 0, 1, true},
	} {
		br, fin := degatsAvecMontants(uint64(c.a), uint64(c.b), c.neg)
		if !chargeDegatsApres(br) || br.BitPos() != fin {
			t.Fatalf("%+v: read to bit %d, want %d", c, br.BitPos(), fin)
		}
		br.refsDuMessage[0] = refDeMessage{presente: true, index: 4, gen: 1}
		br.refsDuMessage[1] = refDeMessage{presente: true, index: 5, gen: 3}
		a := actionDuMessage(7, messageDAction(br, GenreDegatsApres, 0))
		if !a.HasAmounts || a.Amounts != [2]uint8{c.a, c.b} || a.NegativeAmounts != (c.neg == 1) || a.TookNothingOff() != c.nothing {
			t.Errorf("%+v: published %+v, took nothing off %v", c, a, a.TookNothingOff())
		}
		if a.HitPart != 3 || a.Modifier != 1 || a.Actor.Gen != 1 || a.Other.Gen != 3 {
			t.Errorf("%+v: the other fields moved: %+v", c, a)
		}
	}
	if a := actionDuMessage(7, lecture.MessageDAction{Genre: uint8(GenreDegatsApres)}); a.HasAmounts || a.TookNothingOff() {
		t.Errorf("a message whose amounts were not read: %+v", a)
	}
}

// TestAHitKnowsTheScopeMessageAfterIt: only a scope message of the same life, later in the same packet.
func TestAHitKnowsTheScopeMessageAfterIt(t *testing.T) {
	zoom := func(ref uint16, debut uint32) []lecture.MessageDeZoomListe {
		return []lecture.MessageDeZoomListe{{Debut: debut, Ref0: ref, Ref0Presente: true, Niveau: 1}}
	}
	hit := types.FilmActionMessage{Genre: types.FilmActionDamage, HasActor: true, Actor: types.LifeKey{Slot: zoomSlotBase + 4}}
	for _, c := range []struct {
		name  string
		zooms []lecture.MessageDeZoomListe
		want  bool
	}{
		{"after", zoom(4, 300), true}, {"before", zoom(4, 100), false}, {"another life", zoom(5, 300), false}, {"none", nil, false},
	} {
		if got := zoomFollows(c.zooms, 200, hit); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
