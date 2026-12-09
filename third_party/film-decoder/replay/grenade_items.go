// LOCAL-CHANGE (infinite-theater-3d): the grenades lying on dispensers, and their detonation when shot.
package replay

// grenade_items.go — LOCAL-CHANGE (infinite-theater-3d): THE GRENADES A DISPENSER HOLDS, from their
// creation to their end, and THE DETONATION OF ONE THAT IS SHOT.
//
// WHAT THE FILM WRITES. A grenade dispenser's grenades are ti=37 objects created ATTACHED to the
// dispenser's object (i10 opens the "attached" gate, its parent handle naming the dispenser), with the
// GlobalID of their `eqip` tag in the creation record: the carried-equipment walk already reads them
// (grammar/equipement_porte.go) and resolves their family through the same reference as the carried
// equipment (`grenade_plasma` for 0xcaaadcb0, the same id the pickups name), and counts them
// (`coverage.carriedEquipment.grenades`) without publishing them. Their deletion record (`del`) is read
// by the same walk when the frame walk reaches it; their position at creation is the world-equipment
// creation scan's (`Pads.Powerups`, the ti=37 lane of the pads).
//
// A SHOT GRENADE DETONATES AS A PROJECTILE. When gunfire destroys a dispenser's grenade, the film writes a
// `projectile_detonate` message (view A, genre 5) at the grenade, naming a projectile that no throw created
// and no track replicates, in the SAME packet as the grenade object's deletion on a custom game, a few
// packets later on a matchmaking film ([grenadeItemEndAfterUS]). Measured:
//
//   - deb8c6b1 (Live Fire, TasteThePainbow): plasma grenades 1457/1 and 1458/1 on dispenser 1382 (created
//     at 1895.092 s at (11.37, 23.22, 0.41)) are deleted at 1897.243 s and 1897.611 s; the film writes
//     detonations of projectiles 64/1 at 1897.243 s (11.33, 23.17, 0.72) and 65/1 at 1897.611 s
//     (11.45, 23.29, 0.59), the frames after his shots 3651 and 3662. The same dispenser's earlier pair
//     (1435/1, 1436/1) is deleted at 1864.544 s and 1864.577 s with no detonation: his two plasma
//     pickups (frames 2661, 2662).
//   - 41be1009 (Live Fire custom game, same player): plasma grenades 1436/1 and 1437/1 on dispenser 1382
//     (created at 3650.458 s at (11.37, 23.22, 0.41)); detonations of projectiles 0/1 at 3671.377 s
//     (11.33, 23.17, 0.72) and 1/1 at 3671.944 s (11.45, 23.29, 0.59), after his shots 647 and 664 (his
//     in-game recording shows two plasma blasts on the pad), deleted in the same two packets. The
//     dispenser's next pair, 1452/1 and 1453/1, is created at 3701.891 s, 30.5 s after the first.
//
// Live Fire is the one map whose view A positions carry a region index (`regionIndexBits` 2): without its
// region tables in the map catalog, view A reads no detonation on it and the frame walk loses records
// (both films read zero detonations, and 41be1009 neither deletion, on the catalog without them). When a
// grenade's deletion is not read, the detonation alone ends it.
//
// THE LINK IS THE PLACE AND THE LIFE, never a time window alone: a detonation names a grenade of a
// dispenser when the grenade is alive at that instant (created before it, its deletion not read before it)
// and the detonation stands where it lies ([grenadeItemReachH], [grenadeItemReachZ]). A read deletion must
// fall in the detonation's packet or just after ([grenadeItemEndAfterUS]): a grenade that outlives the
// detonation was not the one destroyed. Detonations a throw or a published flight owns (their projectile's
// handle, [detonationHandleBase]) are never taken. Of several grenades that qualify, the one whose
// deletion is read in the detonation's packet, then the nearest, then the lowest slot.
//
// WHAT IS NOT COVERED. A grenade lying on the GROUND (dropped by a player who died) is not attached to
// anything, so the carried-equipment walk does not read it: neither its identity nor its detonation is
// published (no film at hand shows one shot). The shooter is not named: the film's detonation message
// carries no author.

import (
	"cmp"
	"context"
	"log/slog"
	"math"
	"slices"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// GrenadeItem is a grenade lying on a dispenser, from its creation to its end. T0 and T1 are frames of the
// document's axis (Point.T), T1 absent when the film says no end; X/Y/Z its position at creation (axes of
// the tracks, Z the height); R the grenade's rank (`grenadeLabels`), -1 for a family outside them; Family
// the family its tag names; Holder the slot of the dispenser's object (the grenades of one dispenser share
// it). Deto is its detonation when it was shot (its frame equals T1).
type GrenadeItem struct {
	T0     int                `json:"t0"`
	T1     *int               `json:"t1,omitempty"`
	X      float32            `json:"x"`
	Y      float32            `json:"y"`
	Z      float32            `json:"z"`
	R      int                `json:"r"`
	Family string             `json:"family"`
	Holder uint32             `json:"holder"`
	Deto   *GrenadeDetonation `json:"deto,omitempty"`
}

// GrenadeItemCoverage says what the layer read and what it left out. Read: grenade objects the walk read
// attached to something that is not a player; Unpositioned: those without a position at creation (not
// published); BeforeOrigin: those ended before the origin. EndsRead: published grenades whose deletion is
// read; Detonated: those a detonation ends; DetonatedEndUnread: of those, without a read deletion; Open:
// published without an end. Unlinked: genre-5 detonations no throw, flight or dispenser grenade owns.
type GrenadeItemCoverage struct {
	Read               int `json:"read"`
	Unpositioned       int `json:"unpositioned"`
	BeforeOrigin       int `json:"beforeOrigin"`
	Published          int `json:"published"`
	EndsRead           int `json:"endsRead"`
	Detonated          int `json:"detonated"`
	DetonatedEndUnread int `json:"detonatedEndUnread"`
	Open               int `json:"open"`
	Unlinked           int `json:"unlinked"`
}

// grenadeItemReachH / grenadeItemReachZ bound the distance from a grenade's position at creation to its
// detonation: measured 0.06 m and 0.11 m across, 0.31 m and 0.18 m up (the grenades float above the
// dispenser, on its two sockets), on both films. The other unlinked detonations of deb8c6b1 (64 of them)
// stand 2.3 m or more from any dispenser.
const (
	grenadeItemReachH = 0.5
	grenadeItemReachZ = 1.0
)

// grenadeItemEndAfterUS bounds how long after the detonation a read deletion still names the grenade it
// destroyed. Measured: 0 ms (same packet) on the custom games deb8c6b1, 41be1009, 2b58d3c0 (Recharge
// tour), adc4bc45 (Lattice tour), eb7f2f94 (Solitude tour); 117, 133 and 168 ms on the matchmaking film
// 205e48d5 (Recharge), whose three shot dispenser grenades are deleted 4 to 5 frames after their
// detonation (the one at frame 4720, 133 ms, is the Remote Detonation kill). The pair's other grenade,
// alive and untouched, is deleted 368 ms (deb8c6b1) and 567 ms (41be1009) after its sibling's detonation
// at the earliest, so the bound sits between 168 and 368. The 66 ms bound this layer shipped with
// (562d4e37, measured on custom games only) left every matchmaking shot unlinked.
const grenadeItemEndAfterUS uint64 = 250_000

// grenadeRanks names the rank of each grenade family, in the order of `grenadeLabels` (Frag, Plasma,
// Dynamo, Spike; refdata replay_labels.json), the order every grenade rank of the document uses.
var grenadeRanks = map[string]int{
	usageFamilyGrenadeFrag: 0, "grenade_plasma": 1, "grenade_dynamo": 2, "grenade_spike": 3,
}

// grenadeItemInputs is what the layer's assembly receives.
type grenadeItemInputs struct {
	reads       []types.CarriedEquipmentRead
	creations   []types.EquipmentCreation
	detos       []types.ProjectileDetonation
	throws      []grammar.GrenadeThrow
	projectiles []types.ProjectileTrack
	refs        *referenceDesObjetsPortes
	bipeds      map[uint32]bool
	origin      uint64
	step        uint64
}

// grenadeItemLife is one grenade object while the layer is assembled.
type grenadeItemLife struct {
	life      types.LifeKey
	holder    uint32
	family    string
	createdUS uint64
	endUS     uint64
	endRead   bool
	x, y, z   float32
	deto      *types.ProjectileDetonation
}

// buildGrenadeItems assembles the dispensers' grenades and links each shot one to its detonation.
func buildGrenadeItems(in grenadeItemInputs) ([]GrenadeItem, GrenadeItemCoverage) {
	var cov GrenadeItemCoverage
	if in.step == 0 {
		return nil, cov
	}
	lives := grenadeItemLives(in, &cov)
	owned := ownedDetonationHandles(in.throws, in.projectiles)
	detos := slices.Clone(in.detos)
	slices.SortStableFunc(detos, func(a, b types.ProjectileDetonation) int { return cmp.Compare(a.TimestampUS, b.TimestampUS) })
	for i := range detos {
		d := &detos[i]
		if d.Genre != grammar.GenreProjectileDetonate || !d.HasProjectile || !d.HasPosition || owned[d.Projectile] {
			continue
		}
		if g := grenadeShotBy(lives, d); g != nil {
			g.deto = d
			continue
		}
		cov.Unlinked++
	}
	var out []GrenadeItem
	for _, g := range lives {
		// A shot grenade ends at its detonation, the instant it is destroyed (Deto's frame equals T1): its
		// deletion can be read a few packets later ([grenadeItemEndAfterUS]).
		end := g.endUS
		if g.deto != nil {
			end = g.deto.TimestampUS
		}
		if (g.endRead || g.deto != nil) && end < in.origin {
			cov.BeforeOrigin++
			continue
		}
		it := GrenadeItem{T0: itemFrame(g.createdUS, in.origin, in.step), X: round2(g.x), Y: round2(g.y), Z: round2(g.z),
			R: -1, Family: g.family, Holder: g.holder}
		if r, ok := grenadeRanks[g.family]; ok {
			it.R = r
		}
		switch {
		case g.endRead || g.deto != nil:
			t1 := itemFrame(end, in.origin, in.step)
			it.T1 = &t1
		default:
			cov.Open++
		}
		if g.endRead {
			cov.EndsRead++
		}
		if g.deto != nil {
			cov.Detonated++
			if !g.endRead {
				cov.DetonatedEndUnread++
			}
			it.Deto = &GrenadeDetonation{T: itemFrame(g.deto.TimestampUS, in.origin, in.step),
				X: round2(g.deto.X), Y: round2(g.deto.Y), Z: round2(g.deto.Z)}
		}
		out = append(out, it)
	}
	slices.SortStableFunc(out, func(a, b GrenadeItem) int {
		return cmp.Or(cmp.Compare(a.T0, b.T0), cmp.Compare(a.Holder, b.Holder))
	})
	cov.Published = len(out)
	return out, cov
}

// grenadeItemLives reads the grenade objects attached to something that is not a player, with their
// position at creation and their read deletion, in creation order.
func grenadeItemLives(in grenadeItemInputs, cov *GrenadeItemCoverage) []*grenadeItemLife {
	where := map[types.LifeKey][3]float32{}
	for _, c := range in.creations {
		k := types.LifeKey{Slot: c.Slot, Gen: c.Gen}
		if _, seen := where[k]; !seen {
			where[k] = [3]float32{c.X, c.Y, c.Z}
		}
	}
	var lives []*grenadeItemLife
	byLife := map[types.LifeKey]*grenadeItemLife{}
	for _, l := range in.reads {
		switch l.Kind {
		case types.CarriedNew:
			if !l.HasGlobalID || in.bipeds[l.Carrier] {
				continue
			}
			family, issue := in.refs.famille(l.GlobalID)
			if issue != identiteGrenade {
				continue
			}
			cov.Read++
			p, ok := where[l.Object]
			if !ok {
				cov.Unpositioned++
				continue
			}
			g := &grenadeItemLife{life: l.Object, holder: l.Carrier, family: family, createdUS: l.TimestampUS,
				x: p[0], y: p[1], z: p[2]}
			lives = append(lives, g)
			byLife[l.Object] = g
		case types.CarriedDel:
			if g := byLife[l.Object]; g != nil && !g.endRead && l.TimestampUS >= g.createdUS {
				g.endUS, g.endRead = l.TimestampUS, true
			}
		}
	}
	return lives
}

// ownedDetonationHandles lists the detonation handles a throw or a published flight owns: the
// projectile's life without the band's base ([detonationHandleBase]).
func ownedDetonationHandles(throws []grammar.GrenadeThrow, projectiles []types.ProjectileTrack) map[types.LifeKey]bool {
	out := map[types.LifeKey]bool{}
	for _, th := range throws {
		if th.HasLife && th.Life.Slot >= detonationHandleBase {
			out[types.LifeKey{Slot: th.Life.Slot - detonationHandleBase, Gen: th.Life.Gen}] = true
		}
	}
	for _, p := range projectiles {
		if p.Slot >= detonationHandleBase {
			out[types.LifeKey{Slot: p.Slot - detonationHandleBase, Gen: p.Gen}] = true
		}
	}
	return out
}

// grenadeShotBy returns the dispenser grenade detonation `d` destroyed (the rule in the file's header),
// nil when none qualifies.
func grenadeShotBy(lives []*grenadeItemLife, d *types.ProjectileDetonation) *grenadeItemLife {
	var best *grenadeItemLife
	bestSame, bestH := false, math.MaxFloat64
	for _, g := range lives {
		if g.deto != nil || g.createdUS > d.TimestampUS {
			continue
		}
		if g.endRead && (g.endUS < d.TimestampUS || g.endUS > d.TimestampUS+grenadeItemEndAfterUS) {
			continue
		}
		h := math.Hypot(float64(d.X-g.x), float64(d.Y-g.y))
		if h > grenadeItemReachH || math.Abs(float64(d.Z-g.z)) > grenadeItemReachZ {
			continue
		}
		same := g.endRead && g.endUS == d.TimestampUS
		if best == nil || (same && !bestSame) || (same == bestSame && (h < bestH || (h == bestH && g.life.Slot < best.life.Slot))) {
			best, bestSame, bestH = g, same, h
		}
	}
	return best
}

// itemFrame is an instant on the document's frame axis ([frameOf]); an instant before the origin is
// frame 0 (a grenade already on its dispenser when the film's axis starts).
func itemFrame(us, origin, step uint64) int {
	return max(0, frameOf(us, origin, step))
}

// poserLesGrenadesDeDistributeur publishes the dispensers' grenades and their detonations.
func (a *assemblage) poserLesGrenadesDeDistributeur() {
	items, cov := buildGrenadeItems(grenadeItemInputs{
		reads: a.opt.CarriedEquipment, creations: a.opt.Pads.Powerups.Creations, detos: a.opt.Detonations,
		throws: a.opt.Grenades, projectiles: a.opt.Projectiles,
		refs:   nouvelleReferenceDesObjetsPortes(a.opt.EquipmentEnergy, a.opt.Labels.EquipmentFamilies),
		bipeds: publishedSlots(a.doc.Tracks), origin: a.origin, step: a.step,
	})
	a.doc.GrenadeItems = items
	a.doc.Coverage.GrenadeItems = &cov
	logGrenadeItemCoverage(a.ctx, cov)
}

func logGrenadeItemCoverage(ctx context.Context, cov GrenadeItemCoverage) {
	slog.InfoContext(ctx, "replay: dispenser grenades",
		"read", cov.Read, "published", cov.Published, "unpositioned", cov.Unpositioned, "beforeOrigin", cov.BeforeOrigin,
		"endsRead", cov.EndsRead, "detonated", cov.Detonated, "detonatedEndUnread", cov.DetonatedEndUnread,
		"open", cov.Open, "unlinked", cov.Unlinked)
}
