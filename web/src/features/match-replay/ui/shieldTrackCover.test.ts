// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ShieldLightQuad } from '../model/shieldScreen'
import { levelsFromPixels, quadOpacity, rasterizeQuads } from './shieldLightPaint'

// The shield bar's track (#0e5237f3) at one interior texel of its bitmap 43cb4f34 (R 255, G 0,
// B 128, A 194 across the bar's interior, read from the served PNG): own opacity 0.75, both colors'
// alpha 1 (right ARGB 1,1,1,1, left unset), normal blend. It is the only covering quad under the
// fill (the fill's quads are blend 41: alpha out 0). The scene behind it is kept at 1 - alpha.
const key = { width: 4, height: 4 }
const px = new Uint8Array(4 * 4 * 4)
for (let i = 0; i < 16; i++) px.set([255, 0, 128, 194], i * 4)
levelsFromPixels(key, 4, 4, px)
const images = (b: string) => (b === 'track' ? (key as unknown as CanvasImageSource & { width: number; height: number }) : null)

const track = (hud: number): ShieldLightQuad => ({
  bitmap: 'track', m: [1, 0, 0, 1, 0, 0], w: 4, h: 4, flipX: false, flipY: false, tint: [1, 1, 1],
  // The running opacity carries the root's HudOpacity (#deec81e9 bound to hudopacity).
  opacity: 0.75 * hud, additive: false,
  twoTone: { cur: 1, min: 0, max: 1, edge: 0, minEdge: 0, maxEdge: 0, left: [1, 1, 1, 1], right: [1, 1, 1, 1] },
})

const sceneKept = (hud: number) => 1 - rasterizeQuads([track(hud)], images, { x: 0, y: 0, w: 4, h: 4 }, 1).alpha[5]

describe('the shield track covers the scene at HUD Opacity 200', () => {
  it('keeps no scene behind the track at 200: saturate(194/255 x 0.75 x 2) = 1', () => {
    expect(quadOpacity(track(2))).toBe(1.5)
    expect(sceneKept(2)).toBe(0)
  })

  it('keeps today\'s picture at 100: scene x (1 - 194/255 x 0.75)', () => {
    expect(quadOpacity(track(1))).toBe(0.75)
    expect(sceneKept(1)).toBeCloseTo(1 - (194 / 255) * 0.75, 6)
  })

  it('carries an element\'s own opacity over 1 unclamped and saturates color x alpha at the end', () => {
    // The glow / recharge layers: own opacity 2, so col.a 2 at 100 and 4 at 200.
    expect(quadOpacity({ opacity: 2 })).toBe(2)
    expect(quadOpacity({ opacity: 4 })).toBe(4)
    // A plain (not two-tone) quad on a grey texel at alpha 128/255: col.a 2 covers saturate(0.502 x 2)
    // = 1 with twice the color of col.a 1; col.a 4 covers 1 with four times it (a dark grey, unsaturated).
    const plain = new Uint8Array(16 * 4)
    for (let i = 0; i < 16; i++) plain.set([64, 64, 64, 128], i * 4)
    const k2 = { width: 4, height: 4 }
    levelsFromPixels(k2, 4, 4, plain)
    const img = (b: string) => (b === 'plain' ? (k2 as unknown as CanvasImageSource & { width: number; height: number }) : null)
    const quad = (opacity: number): ShieldLightQuad => ({ bitmap: 'plain', m: [1, 0, 0, 1, 0, 0], w: 4, h: 4, flipX: false, flipY: false, tint: [1, 1, 1], opacity, additive: false })
    const at = (opacity: number) => rasterizeQuads([quad(opacity)], img, { x: 0, y: 0, w: 4, h: 4 }, 1)
    const one = at(1), two = at(2), four = at(4)
    expect(two.alpha[5]).toBeCloseTo(Math.min(1, 2 * one.alpha[5]), 6)
    expect(four.alpha[5]).toBe(1)
    expect(one.rgb[15]).toBeGreaterThan(0)
    expect(two.rgb[15]).toBeCloseTo(2 * one.rgb[15], 6)
    expect(four.rgb[15]).toBeCloseTo(Math.min(1, 4 * one.rgb[15]), 6)
  })
})
