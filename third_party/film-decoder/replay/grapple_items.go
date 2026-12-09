// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, nit-grapple): new file, the grapple pulls of an OBJECT.
package replay

// grapple_items.go — THE GRAPPLE THAT PULLS AN OBJECT to the carrier's hand.
//
// WHAT THE FILM CARRIES (2b58d3c0, Recharge, TasteThePainbow grapples the Shock Rifle off its
// pad). The i59 tag==3 body's prefix names an OBJECT instead of a point: the reference of
// category 1 is present, so the game reads no position (`FUN_142f04664`, c != 0). The four reads
// of that shot, film clock, all naming object slot 1405 gen 1 (reference value 893 + base 0x200),
// the weapon the film creates on that pad with family 0x1a22fee6 at (16.13, -13.70, 4.49):
//
//	label 1  3073.004 s   (not published: the hook's lock before the fire)
//	label 2  3073.104 s   the FIRE
//	label 6  3073.254 s   the ATTACH (0.150 s after the fire, the gap of a pull toward a point)
//	label 6  3073.271 s   the same attach, repeated
//
// and nothing else until the native pickup of 0x1a22fee6 by the same biped, 1.0 s after the attach.
// The surface pass (grapple_lines.go) dropped all of them (no position): no rope, no flight.
//
// THE PULL: from the fire (or the attach) to the carrier's PICKUP of that object's family, which
// must fall within grapplePullCapUS of the attach. The anchor is where the object was created (the
// pad, for a pad weapon): the hook flies there, the object flies from there to the hand. An attach
// whose object is no weapon object of the film, or that the carrier never picks up within the cap,
// is counted and not drawn.

import (
	"cmp"
	"fmt"
	"slices"

	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// buildItemGrappleLines builds the item pulls and appends their counts to `cov`. `objs` are the
// weapon objects of the film (attachWeaponPads), `pickups` the published native pickups.
func buildItemGrappleLines(reads []types.GrappleRead, objs []gwPickupObject, pickups []Pickup,
	origin, step uint64, tracks []Track, cov *GrappleCoverage) []GrappleLine {
	if step == 0 || cov == nil {
		return nil
	}
	var list []types.GrappleRead
	for _, r := range reads {
		if r.HasTarget {
			list = append(list, r)
		}
	}
	if len(list) == 0 {
		return nil
	}
	slices.SortStableFunc(list, func(a, b types.GrappleRead) int {
		return cmp.Or(cmp.Compare(a.Slot, b.Slot), cmp.Compare(a.TimestampUS, b.TimestampUS))
	})
	byTrack := make(map[uint32][]*Track, len(tracks))
	for i := range tracks {
		byTrack[tracks[i].Slot] = append(byTrack[tracks[i].Slot], &tracks[i])
	}
	var out []GrappleLine
	for i, r := range list {
		if !r.Heavy {
			cov.ItemFires++
			continue
		}
		if repeatedAttach(list, i) {
			continue
		}
		cov.ItemAttaches++
		startUS := r.TimestampUS
		if f := itemFireOf(list, i); f >= 0 {
			startUS = list[f].TimestampUS
		}
		obj := itemObjectAt(objs, r)
		if obj == nil {
			cov.ItemUnresolved++
			continue
		}
		w := fmt.Sprintf("%08x", obj.FamilyID)
		pk := itemPickupOf(pickups, r, w)
		if pk == nil {
			cov.ItemNoPickup++
			continue
		}
		tAttach := frameOf(r.TimestampUS, origin, step)
		track := lifeCovering(byTrack[r.Slot], tAttach)
		if track == nil {
			cov.ItemNoPickup++ // no published life holds the hook: nowhere to draw the pull
			continue
		}
		t0 := max(frameOf(startUS, origin, step), track.StartFrame)
		t1 := min(pk.T, track.EndFrame)
		if t1 <= t0 {
			cov.ItemNoPickup++
			continue
		}
		out = append(out, GrappleLine{
			Slot: r.Slot, T0: t0, T1: t1,
			AX: round2(obj.Appar.X), AY: round2(obj.Appar.Y), AZ: round2(obj.Appar.Z),
			Item: &GrappleItem{Obj: r.TargetSlot, W: w, TA: max(tAttach, t0)},
		})
	}
	cov.ItemPulls = len(out)
	return out
}

// repeatedAttach says the attach at `i` repeats an earlier attach of the same carrier on the same
// object within grapplePairGapUS (the film sends the attach twice, 0.017 s apart, on 2b58d3c0).
func repeatedAttach(list []types.GrappleRead, i int) bool {
	r := list[i]
	for j := i - 1; j >= 0; j-- {
		p := list[j]
		if p.Slot != r.Slot || r.TimestampUS-p.TimestampUS > grapplePairGapUS {
			return false
		}
		if p.Heavy && sameItemTarget(p, r) {
			return true
		}
	}
	return false
}

// itemFireOf returns the index of the fire that opens the attach at `i`: the latest fire of the
// same carrier on the same object within grapplePairGapUS before it, or -1.
func itemFireOf(list []types.GrappleRead, i int) int {
	r := list[i]
	for j := i - 1; j >= 0; j-- {
		p := list[j]
		if p.Slot != r.Slot || r.TimestampUS-p.TimestampUS > grapplePairGapUS {
			return -1
		}
		if !p.Heavy && sameItemTarget(p, r) {
			return j
		}
	}
	return -1
}

func sameItemTarget(a, b types.GrappleRead) bool {
	return a.TargetSlot == b.TargetSlot && a.TargetGen == b.TargetGen
}

// itemObjectAt returns the weapon object the attach names: same slot and generation, the latest
// one created before the attach (a slot is reused, and its 2-bit generation wraps).
func itemObjectAt(objs []gwPickupObject, r types.GrappleRead) *gwPickupObject {
	var best *gwPickupObject
	for k := range objs {
		o := &objs[k]
		if o.Key.Slot != r.TargetSlot || o.Key.Gen != r.TargetGen || o.Appar.TUS > r.TimestampUS {
			continue
		}
		if best == nil || o.Appar.TUS > best.Appar.TUS {
			best = o
		}
	}
	return best
}

// itemPickupOf returns the carrier's first pickup of family `w` at or after the attach, within
// grapplePullCapUS of it.
func itemPickupOf(pickups []Pickup, r types.GrappleRead, w string) *Pickup {
	var best *Pickup
	for k := range pickups {
		p := &pickups[k]
		if p.Slot != r.Slot || p.W != w || p.tUS < r.TimestampUS || p.tUS > r.TimestampUS+grapplePullCapUS {
			continue
		}
		if best == nil || p.tUS < best.tUS {
			best = p
		}
	}
	return best
}
