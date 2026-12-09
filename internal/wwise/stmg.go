// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package wwise

import (
	"fmt"
	"math"
)

func f32(u uint32) float32 { return math.Float32frombits(u) }

// GameParam is one game parameter of the init bank's STMG chunk: its id (FNV-1 of the lowercase
// name), the value the engine starts it at, and its ramp. The chunk holds no range: a parameter's
// min and max live in the authoring project, not the bank.
type GameParam struct {
	ID       uint32
	Default  float32
	RampType uint32
	RampUp   float32
	RampDown float32
	BuiltIn  uint8
}

// ParseSTMG reads the game parameters of an STMG chunk (bank version 135), ported from the
// infinite-library's mapextractor/internal/himap/wwise_stmg.go (measured against the init bank
// 50c63a23, 18072 bytes, 375 game parameters):
//
//	f32 volume threshold; u16 max voices; u16 max dangerous voices;
//	u32 state groups x (u32 id, u32 default transition, u32 n x 12 bytes);
//	u32 switch groups x (u32 id, u32 rtpc, u8 rtpc type, u32 n x 12 bytes);
//	u32 game params x (u32 id, f32 default, u32 ramp type, f32 up, f32 down, u8 built-in);
//	u32 acoustic textures x 24 bytes.
//
// The chunk must read exactly to its end.
func ParseSTMG(b []byte) ([]GameParam, error) {
	c := &cursor{b: b}
	c.skip(8)
	for n := c.count(12); n > 0 && c.err == nil; n-- {
		c.skip(8)
		c.skip(12 * c.count(12))
	}
	for n := c.count(13); n > 0 && c.err == nil; n-- {
		c.skip(9)
		c.skip(12 * c.count(12))
	}
	var out []GameParam
	for n := c.count(21); n > 0 && c.err == nil; n-- {
		p := GameParam{ID: c.u32()}
		p.Default = f32(c.u32())
		p.RampType = c.u32()
		p.RampUp, p.RampDown = f32(c.u32()), f32(c.u32())
		p.BuiltIn = c.u8()
		out = append(out, p)
	}
	c.skip(24 * c.count(24))
	if c.err == nil && c.p != len(b) {
		c.err = fmt.Errorf("%d bytes left after the last field (+%#x)", len(b)-c.p, c.p)
	}
	if c.err != nil {
		return nil, fmt.Errorf("STMG: %w", c.err)
	}
	return out, nil
}
