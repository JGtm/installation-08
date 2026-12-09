// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import "math"

// Positioning props (AkPropID_128, the Library's akPropID128Names).
const (
	PropPanLR                = 0x0c
	PropPanFR                = 0x0d
	PropPositioningTypeBlend = 0x47
)

// Positioning is the positioning a node chain plays with (CAkParameterNodeBase__SetPositioningParams,
// wwiser): the nearest node of the chain whose positioning bits set bPositioningInfoOverrideParent
// (bit 0), the node itself first, else the root of the chain.
type Positioning struct {
	// Decider is the node whose positioning applies.
	Decider uint32
	// Spatial is the 3D spatialization mode: 0 none, 1 position, 2 position and orientation
	// (uBits3d bits 0-1, read only when bit 1 bHasListenerRelativeRouting is set; 0 otherwise).
	Spatial uint8
	// Panner is ePannerType (bits 2-3): 0 direct speaker assignment, 1 balance-fade (height),
	// 2 steering.
	Panner uint8
	// PanLR, PanFR are the decider's 2D pan props (-100..100; 0 when absent).
	PanLR, PanFR float64
	// Blend is the decider's PositioningTypeBlend (the 3D/2D blend percent), nil when absent.
	Blend *float64
}

// nodePositioning reads a node's positioning byte and, when it has 3D, its 3D byte.
func nodePositioning(o HircObject) (bits, bits3d uint8, ok bool) {
	c, ok := nodeCursor(o)
	if !ok {
		return 0, 0, false
	}
	c.u8() // override parent FX
	if n := int(c.u8()); n > 0 {
		c.skip(1 + 7*n)
	}
	c.u8()    // override attachment params
	c.skip(8) // override bus, direct parent
	c.u8()    // priority bits
	n := int(c.u8())
	c.skip(5 * n)
	n = int(c.u8())
	c.skip(9 * n)
	bits = c.u8()
	if bits&1 != 0 && bits&2 != 0 {
		bits3d = c.u8()
	}
	return bits, bits3d, c.err == nil
}

// PositioningOf finds the positioning a hierarchy node's chain plays with. ok is false when the node
// itself does not read.
func (bk *Bank) PositioningOf(node uint32) (Positioning, bool) {
	var last HircObject
	var lastBits, last3d uint8
	read := false
	seen := map[uint32]bool{}
	for cur := node; cur != 0 && !seen[cur]; {
		seen[cur] = true
		o, ok := bk.object(cur)
		if !ok {
			break
		}
		bits, b3, ok := nodePositioning(o)
		if !ok {
			break
		}
		read = true
		if bits&1 != 0 {
			return positioningFrom(o, bits, b3), true
		}
		last, lastBits, last3d = o, bits, b3
		parent, ok := bk.Parent(cur)
		if !ok {
			break
		}
		cur = parent
	}
	if !read {
		return Positioning{}, false
	}
	return positioningFrom(last, lastBits, last3d), true
}

func positioningFrom(o HircObject, bits, bits3d uint8) Positioning {
	p := Positioning{Decider: o.ID, Panner: (bits >> 2) & 3}
	if bits&2 != 0 {
		p.Spatial = bits3d & 3
	}
	if _, props, ok := nodeProps(o); ok {
		p.PanLR = propDB(props, PropPanLR)
		p.PanFR = propDB(props, PropPanFR)
		if v, ok := props[PropPositioningTypeBlend]; ok {
			b := float64(math.Float32frombits(v))
			p.Blend = &b
		}
	}
	return p
}
