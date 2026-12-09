package grammar

// LOCAL-CHANGE (infinite-theater-3d, 2026-12-01): `damage_aftermath` keeps its damage reporting
// modifier (`FUN_1406d310c(10)`), the enum the dead-state carries.

import "testing"

// degatsAvecModificateur writes a `damage_aftermath` charge whose modifier is `v` and returns it with
// the bit where its reading ends.
func degatsAvecModificateur(v uint64) (*Lecteur, int) {
	var w bitWriter
	w.bit(0)               // FUN_14080d69c : porte fermee
	w.bit(1)               // FUN_1407f2058 : sentinelle
	w.bits(0, 0x13)        // FUN_14076dc04
	w.bit(0)               // [+0x20]
	w.bits(0, 5+5+6)       // trois FUN_1406d84b4
	w.bit(0)               // R(1) du bloc froid
	w.bits(0, 15)          // quinze R(1), le dernier a 0
	w.bits(0, 1+3+5+5+1+4) // bit 19, R(3), deux scalaires, echelle, FUN_1407f1f24
	w.bit(1)               // FUN_1407f1e4c : porte a 1, rien ne suit
	w.bits(0, 4)           // [+0x58] = 0
	w.bit(0)               // FUN_141015740 absent
	w.bits(v, 4)           // FUN_1406d310c(10) : le modificateur
	w.bit(0)               // victime absente
	fin := w.n
	w.bits(0x7f, 7)
	return LecteurSur(w.buf), fin
}

// TestLesDegatsGardentLeurModificateur : the modifier is kept on the read message; a value outside
// the ten-value enum is consumed and not kept.
func TestLesDegatsGardentLeurModificateur(t *testing.T) {
	for _, c := range []struct {
		v    uint64
		want uint8
		lu   bool
	}{{0, 0, true}, {1, 1, true}, {2, 2, true}, {9, 9, true}, {10, 0, false}, {15, 0, false}} {
		br, fin := degatsAvecModificateur(c.v)
		if !chargeDegatsApres(br) || br.BitPos() != fin {
			t.Fatalf("v=%d : fin %d, attendu %d", c.v, br.BitPos(), fin)
		}
		got, lu := br.actionLue.Modificateur()
		if got != c.want || lu != c.lu {
			t.Errorf("v=%d : modificateur (%d, %v), attendu (%d, %v)", c.v, got, lu, c.want, c.lu)
		}
	}
}

// TestLeModificateurPasseALAction : actionDuMessage publishes it on a damage, with the source.
func TestLeModificateurPasseALAction(t *testing.T) {
	br, _ := degatsAvecModificateur(1)
	chargeDegatsApres(br)
	m := br.actionLue
	m.Genre = uint8(GenreDegatsApres)
	a := actionDuMessage(7, m)
	if !a.HasModifier || a.Modifier != 1 || a.HasSource {
		t.Errorf("action %+v : attendu le modificateur 1 et aucune source", a)
	}
}
