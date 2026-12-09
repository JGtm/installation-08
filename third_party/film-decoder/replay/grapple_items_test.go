// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, nit-grapple): new file.
package replay

// grapple_items_test.go — the grapple pull of an OBJECT, on the values of 2b58d3c0 (Recharge,
// TasteThePainbow grapples the Shock Rifle off its pad): film origin 3023.237009 s, 33 ms frames.

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/profile"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

const (
	itemOrigin = 3_023_237_009
	itemStep   = 33_000
)

// itemReads are the film's grapple reads of that shot (label 1 is not published).
func itemReads() []types.GrappleRead {
	rifle := func(ts uint64, heavy bool) types.GrappleRead {
		return types.GrappleRead{Slot: 512, TimestampUS: ts, Heavy: heavy, HasTarget: true, TargetSlot: 1405, TargetGen: 1}
	}
	return []types.GrappleRead{
		rifle(3_073_104_155, false), // the fire
		rifle(3_073_254_458, true),  // the attach (label 6)
		rifle(3_073_270_978, true),  // its repeat
	}
}

// itemObjects is the weapon object the film creates on the Shock Rifle's pad, and one other.
func itemObjects() []gwPickupObject {
	return []gwPickupObject{
		{Key: types.LifeKey{Slot: 1405, Gen: 1}, FamilyID: 0x1a22fee6,
			Appar: gwPadApparition{X: 16.129517, Y: -13.704956, Z: 4.4937134, TUS: 3_023_188_160}},
		{Key: types.LifeKey{Slot: 1406, Gen: 1}, FamilyID: 0x3e070217,
			Appar: gwPadApparition{X: 13.537231, Y: 1.526123, Z: 4.9362183, TUS: 3_023_188_160}},
	}
}

// itemPickups are the carrier's native pickups around the shot: the grapple, then the rifle.
func itemPickups() []Pickup {
	return []Pickup{
		{T: 1414, tUS: 3_069_917_894, Slot: 512, W: "273fe0eb"},
		{T: 1535, tUS: 3_073_921_763, Slot: 512, W: "1a22fee6"},
	}
}

func itemTracks() []Track { return []Track{{Slot: 512, StartFrame: 422, EndFrame: 4178}} }

// TestItemGrapplePullsTheShockRifleToTheHand: one pull, from the fire (frame 1511) to the pickup
// (1535), anchored on the rifle's pad, the object flying from the attach (1515).
func TestItemGrapplePullsTheShockRifleToTheHand(t *testing.T) {
	cov := &GrappleCoverage{}
	lines := buildItemGrappleLines(itemReads(), itemObjects(), itemPickups(), itemOrigin, itemStep, itemTracks(), cov)
	if len(lines) != 1 {
		t.Fatalf("%d pulls, want 1: %+v", len(lines), lines)
	}
	l := lines[0]
	if l.Slot != 512 || l.T0 != 1511 || l.T1 != 1535 || l.AX != 16.13 || l.AY != -13.7 || l.AZ != 4.49 {
		t.Fatalf("pull %+v: want slot 512, t0 1511, t1 1535, anchor (16.13, -13.7, 4.49)", l)
	}
	if l.Item == nil || *l.Item != (GrappleItem{Obj: 1405, W: "1a22fee6", TA: 1515}) {
		t.Fatalf("item %+v: want obj 1405, w 1a22fee6, ta 1515", l.Item)
	}
	want := GrappleCoverage{ItemFires: 1, ItemAttaches: 1, ItemPulls: 1}
	if *cov != want {
		t.Fatalf("coverage %+v, want %+v", *cov, want)
	}
}

// TestItemGrappleWithoutPickupIsNotDrawn: an attach the carrier never picks up within the bound
// (here, the pickup comes 2.6 s after it) is counted, not drawn.
func TestItemGrappleWithoutPickupIsNotDrawn(t *testing.T) {
	late := []Pickup{{T: 1594, tUS: 3_073_254_458 + grapplePullCapUS + 100_000, Slot: 512, W: "1a22fee6"}}
	cov := &GrappleCoverage{}
	if lines := buildItemGrappleLines(itemReads(), itemObjects(), late, itemOrigin, itemStep, itemTracks(), cov); len(lines) != 0 {
		t.Fatalf("drew %+v", lines)
	}
	if cov.ItemNoPickup != 1 || cov.ItemPulls != 0 {
		t.Fatalf("coverage %+v", *cov)
	}
}

// TestItemGrappleOnAnUnknownObjectIsNotDrawn: an object that is no weapon object of the film (a
// power-up, a vehicle) has no anchor to draw: counted.
func TestItemGrappleOnAnUnknownObjectIsNotDrawn(t *testing.T) {
	cov := &GrappleCoverage{}
	if lines := buildItemGrappleLines(itemReads(), itemObjects()[1:], itemPickups(), itemOrigin, itemStep, itemTracks(), cov); len(lines) != 0 {
		t.Fatalf("drew %+v", lines)
	}
	if cov.ItemUnresolved != 1 {
		t.Fatalf("coverage %+v", *cov)
	}
}

// TestPointPullsIgnoreItemReads: the pass toward a point never pairs an object read (no anchor
// quanta), so its counts and pulls do not move.
func TestPointPullsIgnoreItemReads(t *testing.T) {
	lines, cov := buildGrappleLines(itemReads(), profile.MapQuantEntry{}, itemOrigin, itemStep, itemTracks())
	if len(lines) != 0 || cov.LightReads != 0 || cov.HeavyReads != 0 || cov.UnpairedFires != 0 {
		t.Fatalf("point pass read the item reads: %+v %+v", lines, *cov)
	}
}

// TestCodecCarriesTheGrappleTarget: the facts codec (v31) carries the object a read names, beside a
// read toward a point.
func TestCodecCarriesTheGrappleTarget(t *testing.T) {
	entre := append(itemReads(), types.GrappleRead{Slot: 513, TimestampUS: 3_080_000_000, Heavy: true, PosQ: [3]uint32{12, 345, 6789}})
	g := &FilmFacts{}
	g.GrappleReads = entre
	w := &gwriter{}
	encodeCanauxDelta(w, g)
	r := &greader{b: w.b}
	var lu FilmFacts
	decodeCanauxDelta(r, &lu)
	if r.err != nil || !reflect.DeepEqual(entre, lu.GrappleReads) {
		t.Fatalf("round trip: %+v, error %v", lu.GrappleReads, r.err)
	}
}
