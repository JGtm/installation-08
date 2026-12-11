// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { parseHudWires, rasterizeWires, twoToneLight, wireVertex, type HudWireMesh } from './hudWires'
import type { ShieldLightQuad, TwoToneProgram } from './shieldScreen'

const mesh: HudWireMesh = {
  // A unit square on the origin (y up), uv0 as the corner pins carry it: (x + 0.5, 0.5 - y).
  positions: [-0.5, 0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 0, -0.5, -0.5, 0, 0.25, 0, 0],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1, 0.75, 0.5],
  indices: [0, 1, 2, 0, 2, 3],
}

// The top pair's left quad: 2048 x 512, its right edge at the screen's center (x -128..1920, y -276).
const left = { m: [1, 0, 0, 1, -128, -276] as ShieldLightQuad['m'], w: 2048, h: 512, flipX: false, flipY: false }
const right = { ...left, m: [1, 0, 0, 1, 1920, -276] as ShieldLightQuad['m'], flipX: true }

describe('wireVertex', () => {
  it('maps quad_x = (x + 0.5) w, quad_y = (0.5 - y) h through the box', () => {
    expect(wireVertex(mesh, 0, left)).toEqual([-128, -276])
    expect(wireVertex(mesh, 2, left)).toEqual([1920, 236])
    expect(wireVertex(mesh, 4, left)).toEqual([-128 + 0.75 * 2048, -276 + 256])
  })
  it('mirrors a flipped quad about the screen center', () => {
    for (let i = 0; i < 5; i++) {
      const [lx, ly] = wireVertex(mesh, i, left)
      const [rx, ry] = wireVertex(mesh, i, right)
      expect(rx).toBeCloseTo(3840 - lx, 9)
      expect(ry).toBe(ly)
    }
  })
})

// The main stack's program: Cur 0.5, edge 0.03, Left white, Right white at alpha 0 (vertex colors).
const main: TwoToneProgram = { cur: 0.5, min: 0, max: 1, edge: 0.03, minEdge: 0, maxEdge: 0, left: [0.3, 0.6, 1, 1], right: [0.3, 0.6, 1, 0] }

describe('twoToneLight', () => {
  it('lights a texel whose blue is under Cur at Left, times R, A and the opacity', () => {
    const out = [0, 0, 0]
    // B 0.2: c = 1 (Left); mask 1; a = 1 x 1 x 1 x 0.7; rgb = R a Left.
    expect(twoToneLight(main, 0.7, 0.5, 0.2, 1, out)).toBe(true)
    // w = 0.999 at full Left (the program's sat(0.999 s(...))): a = 0.7 x 0.999.
    expect(out[0]).toBeCloseTo(0.5 * 0.7 * 0.999 * 0.3, 9)
    expect(out[2]).toBeCloseTo(0.5 * 0.7 * 0.999, 9)
  })
  it('adds nothing where blue is past Cur + edge (Right is clear)', () => {
    expect(twoToneLight(main, 0.7, 1, 0.6, 1, [0, 0, 0])).toBe(false)
  })
  it('adds nothing where the red line mask is 0', () => {
    const out = [1, 1, 1]
    twoToneLight(main, 0.7, 0, 0.2, 1, out)
    expect(out).toEqual([0, 0, 0])
  })
})

// Real texels of bitm 11a040bc (`libtool bitmap 11a040bc -at u,v`, stored R, B; A 1), one per strip of
// the top mesh rtgo 3b3aa610 (its uv0 bands, `libtool rtgo 3b3aa610 -dump`). The main stacks' program
// (Cur 0.5, edge 0.03, Right clear) lights a texel only where R > 0 and B < 0.53: the strips whose R is 0
// (uv0 v 0.64..0.79, the bracket ticks) or whose B stays above 0.5 (v 0.34..0.44) add nothing, as drawn
// on 2026-12-10 (round 2 look: no brackets, no double line). Kept as the record of what the traced
// program does with these texels; the custom-geometry draw path (CUI batch type 15, own draw path) is
// not traced (TODO.md).
const TOP_TEXELS: { band: string; R: number; B: number; lit: boolean }[] = [
  { band: 'arc (v 0.04..0.14) at u 0.9, its line row', R: 0.188, B: 0.008, lit: true },
  { band: 'arc at u 0.5, its line row', R: 0.082, B: 0.357, lit: true },
  { band: 'arc at u 0.1 (blue 0.702 past Cur)', R: 0, B: 0.702, lit: false },
  { band: 'strip v 0.19..0.29, its line row', R: 0.243, B: 0.082, lit: true },
  { band: 'strip v 0.34..0.44 at u 0.5', R: 0.055, B: 0.745, lit: false },
  { band: 'bracket v 0.49..0.59 at u 0.9', R: 0.671, B: 0.431, lit: true },
  { band: 'bracket at u 0.5 (blue 0.698 past Cur)', R: 0.137, B: 0.698, lit: false },
  { band: 'ticks v 0.64..0.79 (no red at all)', R: 0, B: 0.859, lit: false },
]

describe('the traced program on the top wire texture', () => {
  it.each(TOP_TEXELS)('$band', ({ R, B, lit }) => {
    const out = [0, 0, 0]
    const on = twoToneLight(main, 0.7, R, B, 1, out) && out.some((v) => v > 0)
    expect(on).toBe(lit)
  })
})

describe('rasterizeWires', () => {
  it('draws a mesh at its uv0 into the light buffer, and skips a quad without its mesh', () => {
    const tex = { w: 1, h: 1, data: [255, 0, 51, 255] } // R 1, B 0.2, A 1
    const w = 40, h = 20, light = new Float32Array(w * h * 3)
    const quad: ShieldLightQuad = { bitmap: 'b', m: [1, 0, 0, 1, 0, 0], w: 40, h: 20, flipX: false, flipY: false, tint: [1, 1, 1], opacity: 1, twoTone: main, geo: 'g' }
    expect(rasterizeWires([quad, { ...quad, geo: 'none' }], { g: mesh }, () => tex, light, w, h, 1)).toBe(2)
    expect(light[(10 * w + 20) * 3 + 2]).toBeCloseTo(0.999, 6)
  })
})

describe('parseHudWires', () => {
  it('reads the served meshes and refuses a malformed one', () => {
    expect(parseHudWires({ meshes: { g: mesh } })?.g.indices.length).toBe(6)
    expect(parseHudWires({ meshes: { g: { positions: [0, 0, 0], uvs: [], indices: [] } } })).toBeNull()
  })
})
