// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, nit-grapple): new file.
package grammar

// i59_objet_test.go — the grapple at an OBJECT: the anchor body names the object instead of a point,
// and the reader publishes its references (values of 2b58d3c0, Recharge: the Shock Rifle on its pad
// is object slot 1405 gen 1, reference value 893 = 1405 - 0x200, tail 1).

import "testing"

// i59ObjetRef is the film's reference to the Shock Rifle: gate open, value 893, generation tail 1.
func i59ObjetRef(sonde bool) []champDeFlux {
	if sonde {
		return seul(bit(true), bit(false), champDeFlux{893, 13}, champDeFlux{1, 2}) // category 1: probe at 0
	}
	return seul(bit(true), champDeFlux{893, 13}, champDeFlux{1, 2}) // category 0
}

// i59PrefixeObjet is `FUN_142f27da4` with the reference present: `FUN_142f04664`'s `c` branch
// (R(2), three R(13), R(1)[R(16)]), then the six flags.
func i59PrefixeObjet() []champDeFlux {
	return concat(i59ObjetRef(true),
		seul(fixe(2), fixe(13), fixe(13), fixe(13), bit(true), fixe(16)),
		seul(champDeFlux{0b010101, 6}))
}

// TestI59LAccrocheDUnObjetNommeLObjet: label 6 (raw 5) as the film writes it (the R(8) gate open,
// so no category-5 reference; the category-0 target; one full vector, one constant; R(1); R(24))
// reads to the bit, and publishes the prefix and target references.
func TestI59LAccrocheDUnObjetNommeLObjet(t *testing.T) {
	flux := concat(seul(champDeFlux{5, i59LoiBits}), i59PrefixeObjet(),
		seul(bit(true), champDeFlux{72, 8}), i59ObjetRef(false), i59VecPlein, i59VecConstant,
		seul(bit(true), champDeFlux{0x14fede, 24}))
	buf, total := ecrireFlux(flux)
	br := LecteurSur(buf)
	st := AbilityNonPredictedState{Inner: -1}
	consumeAbilityAnchorBody(br, &st)
	if got := br.BitPos(); got != total {
		t.Fatalf("%d bits consumed, the writer wrote %d", got, total)
	}
	want := AbilityAnchorRef{Present: true, Val: 893, Tail: 1}
	if st.Inner != anchorInnerObjectAttach || !st.Reference || st.PosCarte {
		t.Fatalf("Inner %d Reference %v PosCarte %v: want label 6 with a reference and no position",
			st.Inner, st.Reference, st.PosCarte)
	}
	if st.Ref != want || st.Target != want || st.Source.Present {
		t.Fatalf("Ref %+v Target %+v Source %+v: want both %+v, no source", st.Ref, st.Target, st.Source, want)
	}
	if anchorRefBase+st.Ref.Val != 1405 {
		t.Fatalf("object slot %d, want 1405 (the Shock Rifle's creation record)", anchorRefBase+st.Ref.Val)
	}
}

// TestI59LeTirSurUnObjetNommeLObjet: the fire (label 2) at an object carries the same prefix
// reference; its category-5 reference is absent on the film.
func TestI59LeTirSurUnObjetNommeLObjet(t *testing.T) {
	flux := concat(seul(champDeFlux{1, i59LoiBits}), i59PrefixeObjet(), i59RefAbsente,
		seul(bit(true), champDeFlux{57, 8}))
	buf, total := ecrireFlux(flux)
	br := LecteurSur(buf)
	st := AbilityNonPredictedState{Inner: -1}
	consumeAbilityAnchorBody(br, &st)
	if got := br.BitPos(); got != total {
		t.Fatalf("%d bits consumed, the writer wrote %d", got, total)
	}
	if st.Ref != (AbilityAnchorRef{Present: true, Val: 893, Tail: 1}) || st.Source.Present || st.Target.Present {
		t.Fatalf("Ref %+v Source %+v Target %+v", st.Ref, st.Source, st.Target)
	}
}
