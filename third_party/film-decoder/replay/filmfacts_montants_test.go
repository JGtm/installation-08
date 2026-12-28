// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// TestFactsKeepTheDamageAmounts: the facts file gives back the amounts, their sign, and the message that has
// none (LOCAL-CHANGE infinite-theater-3d, 2026-12-27).
func TestFactsKeepTheDamageAmounts(t *testing.T) {
	msg := types.FilmActionMessage{Genre: types.FilmActionDamage, Actor: types.LifeKey{Slot: 512, Gen: 1}, HasActor: true, HitPart: 3, HasHitPart: true}
	plain, zero, taken, negative := msg, msg, msg, msg
	plain.TimestampUS, zero.TimestampUS, taken.TimestampUS, negative.TimestampUS = 10, 20, 30, 40
	zero.HasAmounts = true
	taken.Amounts, taken.HasAmounts = [2]uint8{17, 31}, true
	negative.Amounts, negative.NegativeAmounts, negative.HasAmounts = [2]uint8{4, 0}, true, true
	taken.BeforeZoom = true
	want := []types.FilmActionMessage{plain, zero, taken, negative}
	w := &gwriter{}
	encodeActionsDuJoueur(w, nil, types.DrawnWeaponStats{}, want)
	r := &greader{b: w.b}
	if _, _, got := decodeActionsDuJoueur(r); r.err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("read back %+v (%v), want %+v", got, r.err, want)
	}
}
