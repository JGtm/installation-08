package replay

// grenade_items_test.go — LOCAL-CHANGE (infinite-theater-3d): the dispensers' grenades and the detonation
// of the ones that are shot (grenade_items.go), on the values both Live Fire films write for the plasma
// dispenser at (11.37, 23.22) (object 1382).

import (
	"reflect"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// The grids that place the films' instants on the frames the decode gives them (33 ms frames; the
// origins are inside the intervals those frames allow).
const (
	padStepUS       = 33_000
	deb8OriginUS    = 1_776_708_000
	live41OriginUS  = 3_649_975_000
	plasmaGlobalID  = 0xcaaadcb0
	fragGlobalID    = 0xbcabbe43
	plasmaDispenser = 1382
	fragDispenser   = 1399
)

func padGrenadeRefs() *referenceDesObjetsPortes {
	return nouvelleReferenceDesObjetsPortes(nil, map[uint32]string{
		plasmaGlobalID: "grenade_plasma", fragGlobalID: "grenade_frag", 0x730dc70f: "translocator_beacon",
	})
}

func padNew(us uint64, slot, holder, gid uint32) types.CarriedEquipmentRead {
	return types.CarriedEquipmentRead{TimestampUS: us, Object: types.LifeKey{Slot: slot, Gen: 1}, Carrier: holder,
		Kind: types.CarriedNew, HasGlobalID: true, GlobalID: gid}
}

func padDel(us uint64, slot, holder uint32) types.CarriedEquipmentRead {
	return types.CarriedEquipmentRead{TimestampUS: us, Object: types.LifeKey{Slot: slot, Gen: 1}, Carrier: holder,
		Kind: types.CarriedDel}
}

func padAt(us uint64, slot uint32, x, y, z float32) types.EquipmentCreation {
	return types.EquipmentCreation{TimestampUS: us, Slot: slot, Gen: 1, X: x, Y: y, Z: z}
}

func padDeto(us uint64, ref uint32, x, y, z float32) types.ProjectileDetonation {
	return types.ProjectileDetonation{TimestampUS: us, Genre: grammar.GenreProjectileDetonate,
		Projectile: types.LifeKey{Slot: ref, Gen: 1}, HasProjectile: true, X: x, Y: y, Z: z, HasPosition: true}
}

// deb8Inputs: deb8c6b1. The plasma pair 1435/1436 is taken (frames 2661, 2662), the next pair 1457/1458
// is shot (detonations 64/1 and 65/1, deleted in the same packets); a frag on dispenser 1399 stays until
// the end; one of the film's 64 other detonations (a weapon's, 4.6 m from the plasma dispenser).
func deb8Inputs() grenadeItemInputs {
	return grenadeItemInputs{
		reads: []types.CarriedEquipmentRead{
			padNew(1_777_191_795, 1435, plasmaDispenser, plasmaGlobalID),
			padNew(1_777_191_795, 1436, plasmaDispenser, plasmaGlobalID),
			padNew(1_777_191_795, 1437, fragDispenser, fragGlobalID),
			padDel(1_864_544_073, 1435, plasmaDispenser),
			padDel(1_864_577_349, 1436, plasmaDispenser),
			padNew(1_895_091_556, 1457, plasmaDispenser, plasmaGlobalID),
			padNew(1_895_091_556, 1458, plasmaDispenser, plasmaGlobalID),
			padDel(1_897_243_249, 1457, plasmaDispenser),
			padDel(1_897_611_001, 1458, plasmaDispenser),
		},
		creations: []types.EquipmentCreation{
			padAt(1_777_191_795, 1435, 11.37, 23.22, 0.41), padAt(1_777_191_795, 1436, 11.37, 23.22, 0.41),
			padAt(1_777_191_795, 1437, -6.60, 30.20, 1.70),
			padAt(1_895_091_556, 1457, 11.37, 23.22, 0.41), padAt(1_895_091_556, 1458, 11.37, 23.22, 0.41),
		},
		detos: []types.ProjectileDetonation{
			padDeto(1_878_909_000, 0, 6.82, 34.85, -0.33),
			padDeto(1_897_611_001, 65, 11.45, 23.29, 0.59),
			padDeto(1_897_243_249, 64, 11.33, 23.17, 0.72),
		},
		refs: padGrenadeRefs(), bipeds: map[uint32]bool{512: true}, origin: deb8OriginUS, step: padStepUS,
	}
}

func intp(v int) *int { return &v }

func TestShotDispenserGrenadesDetonate(t *testing.T) {
	items, cov := buildGrenadeItems(deb8Inputs())
	plasma := func(t0, t1 int, deto *GrenadeDetonation) GrenadeItem {
		return GrenadeItem{T0: t0, T1: intp(t1), X: 11.37, Y: 23.22, Z: 0.41, R: 1, Family: "grenade_plasma",
			Holder: plasmaDispenser, Deto: deto}
	}
	want := []GrenadeItem{
		plasma(14, 2661, nil),
		plasma(14, 2662, nil),
		{T0: 14, X: -6.6, Y: 30.2, Z: 1.7, R: 0, Family: "grenade_frag", Holder: fragDispenser},
		plasma(3587, 3652, &GrenadeDetonation{T: 3652, X: 11.33, Y: 23.17, Z: 0.72}),
		plasma(3587, 3663, &GrenadeDetonation{T: 3663, X: 11.45, Y: 23.29, Z: 0.59}),
	}
	if !reflect.DeepEqual(items, want) {
		t.Fatalf("items:\n got %+v\nwant %+v", items, want)
	}
	wantCov := GrenadeItemCoverage{Read: 5, Published: 5, EndsRead: 4, Detonated: 2, Open: 1, Unlinked: 1}
	if cov != wantCov {
		t.Fatalf("coverage %+v, want %+v", cov, wantCov)
	}
}

// 41be1009 on the catalog without Live Fire's region tables: the walk read neither deletion of the shot
// pair 1436/1437, so each detonation alone ends one grenade, the lower slot first.
func TestShotDispenserGrenadeWithoutReadDeletion(t *testing.T) {
	in := grenadeItemInputs{
		reads: []types.CarriedEquipmentRead{
			padNew(3_650_457_532, 1436, plasmaDispenser, plasmaGlobalID),
			padNew(3_650_457_532, 1437, plasmaDispenser, plasmaGlobalID),
		},
		creations: []types.EquipmentCreation{
			padAt(3_650_457_532, 1436, 11.37, 23.22, 0.41), padAt(3_650_457_532, 1437, 11.37, 23.22, 0.41),
		},
		detos: []types.ProjectileDetonation{
			padDeto(3_671_377_067, 0, 11.33, 23.17, 0.72),
			padDeto(3_671_944_308, 1, 11.45, 23.29, 0.59),
		},
		refs: padGrenadeRefs(), origin: live41OriginUS, step: padStepUS,
	}
	items, cov := buildGrenadeItems(in)
	if len(items) != 2 || items[0].Deto == nil || items[1].Deto == nil {
		t.Fatalf("two shot grenades expected: %+v", items)
	}
	if *items[0].T1 != 648 || items[0].Deto.T != 648 || *items[1].T1 != 665 || items[1].Deto.T != 665 {
		t.Fatalf("ends %d/%d and %d/%d, want 648 and 665", *items[0].T1, items[0].Deto.T, *items[1].T1, items[1].Deto.T)
	}
	if cov.DetonatedEndUnread != 2 || cov.Open != 0 {
		t.Fatalf("coverage %+v: both ended by their detonation", cov)
	}
}

// A detonation a throw owns (its projectile's handle) is the throw's, even at the dispenser.
func TestThrowDetonationIsNotADispenserGrenade(t *testing.T) {
	in := deb8Inputs()
	in.throws = []grammar.GrenadeThrow{{TimestampUS: 1_896_000_000, Life: types.LifeKey{Slot: detonationHandleBase + 64, Gen: 1}, HasLife: true}}
	items, cov := buildGrenadeItems(in)
	for _, it := range items {
		if it.Deto != nil && it.Deto.T == 3652 {
			t.Fatalf("detonation 64/1 is the throw's, not grenade %+v", it)
		}
	}
	if cov.Detonated != 1 {
		t.Fatalf("coverage %+v: only 65/1 is a dispenser grenade's", cov)
	}
}

// A grenade whose deletion is read well after a detonation at its place was not destroyed by it.
func TestGrenadeOutlivingADetonationIsNotIt(t *testing.T) {
	in := deb8Inputs()
	in.reads[7] = padDel(1_897_243_249+5_000_000, 1457, plasmaDispenser)
	in.reads[8] = padDel(1_897_611_001+5_000_000, 1458, plasmaDispenser)
	items, cov := buildGrenadeItems(in)
	for _, it := range items {
		if it.Deto != nil {
			t.Fatalf("no grenade is destroyed by a detonation it outlives: %+v", it)
		}
	}
	if cov.Unlinked != 3 {
		t.Fatalf("coverage %+v: three unlinked detonations", cov)
	}
}

// 205e48d5 (Recharge, matchmaking): the plasma dispenser 1399's grenade 1625 is shot at frame 4720 (the
// Remote Detonation kill, detonation 38/1) and its deletion is read 133 ms later (frame 4724); its sibling
// 1624 stays until a pickup 2886 ms later. The late deletion still names the grenade the detonation
// destroyed, and the grenade ends at its detonation (frame 4720), not at the deletion read.
func TestShotDispenserGrenadeDeletedPacketsLater(t *testing.T) {
	const deto, origin, pad1399 = 6_128_996_162, 6_128_996_162 - 4720*padStepUS, 1399
	created := uint64(deto - 16_533_000)
	in := grenadeItemInputs{
		reads: []types.CarriedEquipmentRead{
			padNew(created, 1624, pad1399, plasmaGlobalID),
			padNew(created, 1625, pad1399, plasmaGlobalID),
			padDel(deto+133_000, 1625, pad1399),
			padDel(deto+2_886_000, 1624, pad1399),
		},
		creations: []types.EquipmentCreation{
			padAt(created, 1624, 3.10, 5.20, 2.20), padAt(created, 1625, 3.10, 5.20, 2.20),
		},
		detos: []types.ProjectileDetonation{padDeto(deto, 38, 3.29, 5.17, 2.52)},
		refs:  padGrenadeRefs(), origin: origin, step: padStepUS,
	}
	items, cov := buildGrenadeItems(in)
	var shot []GrenadeItem
	for _, it := range items {
		if it.Deto != nil {
			shot = append(shot, it)
		}
	}
	want := GrenadeDetonation{T: 4720, X: 3.29, Y: 5.17, Z: 2.52}
	if len(shot) != 1 || *shot[0].Deto != want || *shot[0].T1 != 4720 || shot[0].R != 1 {
		t.Fatalf("one shot plasma grenade at frame 4720 expected: %+v", items)
	}
	if cov.Detonated != 1 || cov.Unlinked != 0 {
		t.Fatalf("coverage %+v", cov)
	}
}

// A grenade attached to a player (a published track's slot) is carried, not on a dispenser.
func TestGrenadeOnAPlayerIsNotADispenserGrenade(t *testing.T) {
	in := deb8Inputs()
	in.bipeds[fragDispenser] = true
	items, _ := buildGrenadeItems(in)
	for _, it := range items {
		if it.Holder == fragDispenser {
			t.Fatalf("grenade on slot %d published: %+v", fragDispenser, it)
		}
	}
}
