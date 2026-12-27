// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

// chain_arcs.go — the bolts a shot sends on from what it hit: the Shock Rifle's arcs, the Disruptor's.
//
// THE DATA (infinite-library chain-and-continuous-damage.md, projectile-fields.md sections 3 and 7,
// CONFIRMED there): a projectile's `submunition events` (root +0xc00, 0x144 bytes an element) name the
// projectiles it spawns; one with a `chaining attach effect` (root +0x9a4) draws that effect between
// the object it leaves and the one it sticks to. The Shock Rifle's 96555d72 spawns 232cea71 from a hit
// unit, crate, device or weapon to an enemy or a neutral one of those within 3.5 units, and c489908c
// from a charged hit on an enemy to another within 5; both draw effe b76936d8, and so does the
// Disruptor's cb508a1a.
//
// THE FILM names every damage's `jpt!` (Damage.Src), and each of these bolts deals its own (232cea71
// 1ae38096, c489908c d8cea1aa, cb508a1a ffebe84e), so a damage says by itself that an arc dealt it. Over
// 151 stored films (2026-12-27) 1ae38096 is on 154 damages of players and 88 of objects; the player the
// same shooter hit just before stands 2.5 units from the arc's (median; 3.4 at the 90th percentile).

import (
	"context"
	"fmt"
	"log/slog"
	"slices"

	"github.com/llampwall/infinite-theater-3d/internal/ekurport"
	"github.com/llampwall/infinite-theater-3d/internal/weaponicons"
)

const (
	projOffDetonationDamage = 0x7a4 // detonation damage (`jpt!`)
	projOffAttachedDamage   = 0x7c0 // attached detonation damage (`jpt!`)
	projOffChainEffect      = 0x9a4 // chaining attach effect
	projOffImpactDamage     = 0xa00 // impact damage (`jpt!`)
	projOffSubmunitions     = 0xc00 // submunition events
	submunitionStride       = 0x144
	submunitionOffType      = 0x0
	submunitionOffRange     = 0xfc // target acquisition/orientation check distance: how far a target is looked for
	submunitionDepth        = 3    // projectiles deep a barrel's children are followed
	groupDamage             = "jpt!"
	maxSubmunitionRange     = 100
)

// ChainArc is a bolt a shot sends on from what it hit, by the damage it deals (`ShotTable.Chains`).
type ChainArc struct {
	Projectile string `json:"projectile"`
	// Effect: the effect drawn from the object the bolt leaves to the one it sticks to.
	Effect string `json:"effect"`
	// Range: how far from the object it leaves its target may be (world units), the longest of the
	// events that spawn it.
	Range float32 `json:"range"`
	// From: the projectiles whose events spawn it (itself when it chains on), by projectile.
	From []ChainParent `json:"from"`
}

// ChainParent is a projectile that sends a bolt on, and the damages (`jpt!`) it deals itself.
type ChainParent struct {
	Projectile string   `json:"projectile"`
	Damages    []string `json:"damages"`
}

// child is one spawned projectile and how far its event looks for a target.
type child struct {
	proj     uint32
	distance float32
}

// chainNode is what a `proj` tag says of chaining (0: the tag names none).
type chainNode struct {
	effect, impact, detonation, attached uint32
	children                             []child
}

// readChainNode reads a `proj` tag's chain effect, its damages and the projectiles it spawns.
func readChainNode(raw []byte) (n chainNode, err error) {
	root, err := rootOfSize(raw, projRootSize)
	if err != nil {
		return n, err
	}
	for _, f := range []struct {
		off   int
		group string
		into  *uint32
	}{
		{projOffChainEffect, groupEffect, &n.effect},
		{projOffImpactDamage, groupDamage, &n.impact},
		{projOffDetonationDamage, groupDamage, &n.detonation},
		{projOffAttachedDamage, groupDamage, &n.attached},
	} {
		if *f.into, err = refOf(root, f.off, f.group); err != nil {
			return n, err
		}
	}
	events, err := root.Block(projOffSubmunitions, submunitionStride)
	if err != nil {
		return n, err
	}
	for i := 0; i < events.Len(); i++ {
		c, ok, err := spawned(events.At(i))
		if err != nil {
			return n, err
		}
		if ok {
			n.children = append(n.children, c)
		}
	}
	return n, nil
}

// spawned reads one submunition event; ok is false when it spawns no projectile (a crate).
func spawned(e ekurport.Struct) (c child, ok bool, err error) {
	id, g, ok := e.TagRef(submunitionOffType)
	if !ok || g != groupProjectile {
		return child{}, false, nil
	}
	d, err := e.F32(submunitionOffRange)
	if err != nil {
		return child{}, false, err
	}
	if !(d >= 0 && d <= maxSubmunitionRange) {
		return child{}, false, fmt.Errorf("%w: a submunition's range is %g", errLayout, d)
	}
	return child{proj: uint32(id), distance: d}, true, nil
}

// damages lists the distinct damages the projectile deals.
func (n chainNode) damages() []string {
	out := []string{}
	for _, d := range []uint32{n.impact, n.detonation, n.attached} {
		if k := fmt.Sprintf("%08x", d); d != 0 && !slices.Contains(out, k) {
			out = append(out, k)
		}
	}
	return out
}

// chainNodes reads the projectiles of `barrels` and those they spawn, submunitionDepth deep. One that
// cannot be read is left out (logged): its arcs are not drawn, the shot itself is unchanged.
func (r shotReader) chainNodes(ctx context.Context, barrels []weaponicons.BarrelShot) map[uint32]chainNode {
	nodes := map[uint32]chainNode{}
	seen := map[uint32]bool{}
	var next []uint32
	for _, b := range barrels {
		next = append(next, b.Projectile)
	}
	for depth := 0; depth <= submunitionDepth && len(next) > 0; depth++ {
		var after []uint32
		for _, id := range next {
			if seen[id] {
				continue
			}
			seen[id] = true
			raw, err := r.ix.Extract(id)
			if err != nil {
				continue
			}
			n, err := readChainNode(raw)
			if err != nil {
				slog.WarnContext(ctx, "projectile's children unreadable: its arcs left out", "projectile", fmt.Sprintf("%08x", id), "err", err)
				continue
			}
			nodes[id] = n
			for _, c := range n.children {
				after = append(after, c.proj)
			}
		}
		next = after
	}
	return nodes
}

// chains reads, into out.Chains, the bolts the weapons of `barrels` send on from a hit.
func (r shotReader) chains(ctx context.Context, barrels []weaponicons.BarrelShot, out *ShotTable) error {
	r.beams = true // the arc is a beam generator
	nodes := r.chainNodes(ctx, barrels)
	parents := make([]uint32, 0, len(nodes))
	for id := range nodes {
		parents = append(parents, id)
	}
	slices.Sort(parents)
	for _, parent := range parents {
		n := nodes[parent]
		for _, c := range n.children {
			bolt := nodes[c.proj]
			if bolt.effect == 0 || bolt.impact == 0 {
				continue
			}
			damage := fmt.Sprintf("%08x", bolt.impact)
			arc, known := out.Chains[damage]
			if !known {
				fx, err := r.effect(ctx, bolt.effect, out.Effects)
				if err != nil {
					return err
				}
				if fx == nil {
					continue
				}
				arc = ChainArc{Projectile: fmt.Sprintf("%08x", c.proj), Effect: fmt.Sprintf("%08x", bolt.effect)}
			}
			arc.Range = max(arc.Range, c.distance)
			from := fmt.Sprintf("%08x", parent)
			if !slices.ContainsFunc(arc.From, func(p ChainParent) bool { return p.Projectile == from }) {
				arc.From = append(arc.From, ChainParent{Projectile: from, Damages: n.damages()})
			}
			if out.Chains == nil {
				out.Chains = map[string]ChainArc{}
			}
			out.Chains[damage] = arc
		}
	}
	return nil
}
