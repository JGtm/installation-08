// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { dropWallAnimValue, parseDropWall, type DropWallAnim } from './dropWallMaterial3d'
import { wallTransition } from './dropWall3d'

const entry = {
  bloc: '91625e05',
  model: 'attach-91625e05',
  material: '7f25ce10',
  shader: 'ba125350',
  additive: true,
  textures: { base_pattern_texture: { file: 'fx-a.png', srgb: false, transform: [10, 5, 0, 0], uv: 1 } },
  scalars: { radius: 1.5 },
  colors: { primary_col: [0.93, 0.96, 0.67] },
  anims: [],
}

describe('parseDropWall — the library index\'s drop_wall entry', () => {
  it('reads a well-formed entry', () => {
    expect(parseDropWall({ drop_wall: entry })?.scalars.radius).toBe(1.5)
  })

  it('answers null for an index without it or with a malformed one (an 80 library)', () => {
    expect(parseDropWall({})).toBeNull()
    expect(parseDropWall({ drop_wall: { ...entry, model: 'wall.glb' } })).toBeNull()
    expect(parseDropWall({ drop_wall: { ...entry, textures: { x: { file: 'a' } } } })).toBeNull()
  })
})

describe('dropWallAnimValue — a UV scroll at a time', () => {
  // TestDropWallFromGame: base_pattern offset.v, frequency 0.05, out 0..1.
  const a: DropWallAnim = { target: 'base_pattern_texture', component: 3, period: 1, wave: 6, frequency: 0.05, phase: 0, subMin: 0, subMax: 1, outMin: 0, outMax: 1 }

  it('ramps over one cycle of its frequency and wraps', () => {
    expect(dropWallAnimValue(a, 0)).toBe(0)
    expect(dropWallAnimValue(a, 10)).toBeCloseTo(0.5)
    expect(dropWallAnimValue(a, 25)).toBeCloseTo(0.25)
  })

  it('runs from outMin to outMax, reversed ones included', () => {
    expect(dropWallAnimValue({ ...a, outMin: 1, outMax: 0 }, 10)).toBeCloseTo(0.5)
    expect(dropWallAnimValue({ ...a, outMin: 0, outMax: -1 }, 5)).toBeCloseTo(-0.25)
  })
})

describe('wallTransition — the shield\'s transition phase from the film\'s phase', () => {
  it('forms as it rises and unforms as it dissolves', () => {
    expect(wallTransition({ rise: 0, dissolve: 0 })).toBe(0)
    expect(wallTransition({ rise: 1, dissolve: 0 })).toBe(1)
    expect(wallTransition({ rise: 1, dissolve: 0.5 })).toBe(0.5)
  })
})
