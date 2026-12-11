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
    expect(out[0]).toBeCloseTo(0.5 * 0.7 * 0.3, 9)
    expect(out[2]).toBeCloseTo(0.35, 9)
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

describe('rasterizeWires', () => {
  it('draws a mesh at its uv0 into the light buffer, and skips a quad without its mesh', () => {
    const tex = { w: 1, h: 1, data: [255, 0, 51, 255] } // R 1, B 0.2, A 1
    const w = 40, h = 20, light = new Float32Array(w * h * 3)
    const quad: ShieldLightQuad = { bitmap: 'b', m: [1, 0, 0, 1, 0, 0], w: 40, h: 20, flipX: false, flipY: false, tint: [1, 1, 1], opacity: 1, twoTone: main, geo: 'g' }
    expect(rasterizeWires([quad, { ...quad, geo: 'none' }], { g: mesh }, () => tex, light, w, h, 1)).toBe(2)
    expect(light[(10 * w + 20) * 3 + 2]).toBeCloseTo(1, 6)
  })
})

describe('parseHudWires', () => {
  it('reads the served meshes and refuses a malformed one', () => {
    expect(parseHudWires({ meshes: { g: mesh } })?.g.indices.length).toBe(6)
    expect(parseHudWires({ meshes: { g: { positions: [0, 0, 0], uvs: [], indices: [] } } })).toBeNull()
  })
})
