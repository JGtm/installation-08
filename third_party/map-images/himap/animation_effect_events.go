// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// Package himap — animation_effect_events.go (LOCAL-CHANGE (infinite-theater-3d)): the effects a
// clip fires as it runs, on which frame and at which marker. Ported from The Library's
// clip_events.go (infinite-library, census_clip_events_gamefiles_test.go):
//
//	root +0x68   effect references (24 bytes): name StringID +0, variants TagBlock +4
//	variant (96 bytes): tag reference +0x00 (GlobalID +0x08), model reference +0x20 (GlobalID
//	             +0x28), object reference +0x40 (GlobalID +0x48)
//	member +0x38 effect events (8 bytes): reference i16 +0 (index into the effect references, -1
//	             for none), frame u16 +2, marker StringID +4 (0 for the object's origin)
//
// The default variant is the Library's EventRef.Default: the first that names a tag for any model
// and object, else the first that names a tag.
package himap

import (
	"context"
	"math"
)

const (
	jmadOffEffectRefs       = 0x68
	effectRefStride         = 24
	effectRefOffVariants    = 4
	effectVariantStride     = 96
	effectVariantOffTag     = 0x08
	effectVariantOffModel   = 0x28
	effectVariantOffObject  = 0x48
	memberOffEffectEvents   = 0x38
	memberEffectEventStride = 8
)

// ClipEffectEvent is one effect event of a clip: on frame Frame, effect Effect (an `effe`
// GlobalID) plays at marker Marker (a StringID, 0 for the object's origin).
type ClipEffectEvent struct {
	Frame  int
	Effect uint32
	Marker uint32
}

// memberEffectEvent is a member's raw event: an index into the graph's effect references.
type memberEffectEvent struct {
	ref, frame int
	marker     uint32
}

// memberEffectEvents reads the effect events of the member at offset o of block `block`; nil
// without any (or unreadable: a member's events never stop the graph's read).
func memberEffectEvents(n *navigateurTag, block, o int) []memberEffectEvent {
	b, nb, err := n.enregistrements(block, o+memberOffEffectEvents, memberEffectEventStride)
	if err != nil || nb == 0 {
		return nil
	}
	out := make([]memberEffectEvent, 0, nb)
	for k := 0; k < nb; k++ {
		e := k * memberEffectEventStride
		out = append(out, memberEffectEvent{ref: int(int16(u16(b, e))), frame: int(u16(b, e+2)), marker: uint32(u32(b, e+4))})
	}
	return out
}

// litEffectRefs reads the default effect of each of the root's effect references into
// g.effectRefs (0 where an entry names none). Unreadable lists leave it empty: the clips then fire
// nothing, and the graph still reads.
func (g *GrapheAnimation) litEffectRefs(n *navigateurTag, r int) error {
	_, nb, err := n.enregistrements(r, jmadOffEffectRefs, effectRefStride)
	if err != nil || nb == 0 {
		return nil
	}
	g.effectRefs = make([]uint32, nb)
	list := n.tagBlock(r, jmadOffEffectRefs)
	if list < 0 {
		return nil
	}
	for _, l := range n.blocs[list] {
		if l.champ%effectRefStride != effectRefOffVariants {
			continue
		}
		vb, nv, err := n.enregistrements(list, l.champ, effectVariantStride)
		if err != nil {
			continue
		}
		g.effectRefs[l.champ/effectRefStride] = defaultVariant(vb, nv)
	}
	return nil
}

// defaultVariant is the effect of the first of nv variants in vb naming one for any model and
// object, else of the first naming one; 0 when none does.
func defaultVariant(vb []byte, nv int) uint32 {
	var first uint32
	for v := 0; v < nv; v++ {
		o := v * effectVariantStride
		tag := refID(vb, o+effectVariantOffTag)
		if tag == 0 {
			continue
		}
		if refID(vb, o+effectVariantOffModel) == 0 && refID(vb, o+effectVariantOffObject) == 0 {
			return tag
		}
		if first == 0 {
			first = tag
		}
	}
	return first
}

// refID reads a GlobalID, 0 for a null one.
func refID(b []byte, o int) uint32 {
	id := uint32(u32(b, o))
	if id == math.MaxUint32 {
		return 0
	}
	return id
}

// EffectEvents returns the effect events of animation `rank`, in member order, each resolved to
// its default effect; events naming no effect are left out.
func (g *GrapheAnimation) EffectEvents(rank int) []ClipEffectEvent {
	if rank < 0 || rank >= len(g.Animations) {
		return nil
	}
	a := g.Animations[rank]
	m, ok := g.membres[[2]int{a.Groupe, a.Membre}]
	if !ok {
		return nil
	}
	var out []ClipEffectEvent
	for _, e := range m.effects {
		if e.ref < 0 || e.ref >= len(g.effectRefs) || g.effectRefs[e.ref] == 0 {
			continue
		}
		out = append(out, ClipEffectEvent{Frame: e.frame, Effect: g.effectRefs[e.ref], Marker: e.marker})
	}
	return out
}

// GraphesDeIndex reads graph `jmad` and those it inherits from module index `ix` (GraphesDepuis
// without an Arsenal: the readers that only hold an index).
func GraphesDeIndex(ctx context.Context, ix *ModuleIndex, jmad uint32) (*GraphesAnimation, error) {
	return (&Arsenal{geo: ix}).GraphesDepuis(ctx, jmad)
}
