// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { HUD_WARP_MODE, HUD_WARP_SHIELD, warpCanvasToView, warpNdc } from './hudWarp'

describe('warpNdc', () => {
  it('keeps the view center in place', () => {
    for (const w of [HUD_WARP_SHIELD, HUD_WARP_MODE]) {
      const [x, y] = warpNdc(w, 0, 0)
      expect(x).toBeCloseTo(0, 9)
      expect(y).toBeCloseTo(0, 9)
    }
  })

  it('shrinks the shield screen toward the center (0.79 x 0.77 there)', () => {
    expect(warpNdc(HUD_WARP_SHIELD, 1e-4, 0)[0] / 1e-4).toBeCloseTo(0.7877, 3)
    expect(warpNdc(HUD_WARP_SHIELD, 0, 1e-4)[1] / 1e-4).toBeCloseTo(0.7719, 3)
  })

  it('is mirror symmetric', () => {
    const [x1, y1] = warpNdc(HUD_WARP_SHIELD, 0.4, 0.8)
    const [x2, y2] = warpNdc(HUD_WARP_SHIELD, -0.4, 0.8)
    expect(x2).toBeCloseTo(-x1, 9)
    expect(y2).toBeCloseTo(y1, 9)
  })
})

describe('warpCanvasToView', () => {
  it('bends a straight line near the top: its ends sit higher than its middle', () => {
    // A horizontal line at canvas y 162 across the shield bar (x 1450..2390) on a 3840 x 2160 view.
    const mid = warpCanvasToView(HUD_WARP_SHIELD, 1920, 162, 3840, 2160)
    const end = warpCanvasToView(HUD_WARP_SHIELD, 1450, 162, 3840, 2160)
    expect(mid[1]).toBeCloseTo(287.8, 0)
    expect(end[1]).toBeLessThan(mid[1])
    expect(mid[1] - end[1]).toBeGreaterThan(5)
    expect(mid[1] - end[1]).toBeLessThan(12)
  })

  it('moves the bottom strip up and in (the score bar)', () => {
    const [x, y] = warpCanvasToView(HUD_WARP_MODE, 1920, 2000, 3840, 2160)
    expect(x).toBeCloseTo(1920, 6)
    expect(y).toBeCloseTo(1946.2, 0)
  })

  it('lays the canvas at the view height, centered across a wider view', () => {
    const [x16] = warpCanvasToView(HUD_WARP_MODE, 1000, 1080, 1920, 1080)
    const [xWide] = warpCanvasToView(HUD_WARP_MODE, 1000, 1080, 2520, 1080)
    expect(xWide - 300).toBeCloseTo(x16, 6)
  })
})
