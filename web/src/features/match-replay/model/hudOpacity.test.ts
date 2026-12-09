// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { HUD_OPACITY_DEFAULT, HUD_OPACITY_MAX, hudOpacityAbove, hudOpacityAlpha, hudOpacityContext, quadBoostFilter, setHudOpacitySetting, vectorOpacityAbove } from './hudOpacity'
import { quadAlpha } from './reticleScreens'
import { feedPlateAlpha } from './feedBackground'
import { scoreMeterPixel } from '../ui/scoreBarPaint'

describe('hudOpacity', () => {
  it('defaults to the maximum, Jordan\'s setting', () => {
    expect(HUD_OPACITY_DEFAULT).toBe(HUD_OPACITY_MAX)
  })

  it('splits setting / 100 between the HUD group and the CUI context', () => {
    for (const s of [0, 50, 100, 150, 200]) expect(hudOpacityAlpha(s) * hudOpacityAbove(s)).toBeCloseTo(s / 100)
  })

  it('carries own opacity x HUD Opacity unclamped to the quad (track 0.75, glow 2)', () => {
    setHudOpacitySetting(200)
    expect(hudOpacityAlpha(200) * quadAlpha(0.75 * hudOpacityContext())).toBe(1.5)
    // The shield glow and recharge layers (own opacity 2): col.a 4 at 200, 2 at 100.
    expect(hudOpacityAlpha(200) * quadAlpha(2 * hudOpacityContext())).toBe(4)
    setHudOpacitySetting(100)
    expect(hudOpacityAlpha(100) * quadAlpha(0.75 * hudOpacityContext())).toBe(0.75)
    expect(hudOpacityAlpha(100) * quadAlpha(2 * hudOpacityContext())).toBe(2)
    setHudOpacitySetting(HUD_OPACITY_DEFAULT)
  })

  it('takes the factor on the hand-ported widgets: plate, icon, score meter', () => {
    // The kill feed plate (vector polygon, own 0.5 at the default setting): opaque at 200.
    expect(feedPlateAlpha(50, 2)).toBe(1)
    expect(feedPlateAlpha(50, 1)).toBe(0.5)
    expect(vectorOpacityAbove(0.65, 2)).toBe(1)
    // The icon quad: no filter at 100, brightness 2^(1/2.4) at 200.
    expect(quadBoostFilter(1)).toBeUndefined()
    expect(quadBoostFilter(2)).toBe(`brightness(${(2 ** (1 / 2.4)).toFixed(4)})`)
    // The score meter's fill body (bitmap alpha 217/255) covers the scene at 200, not at 100.
    const t = [0.687, 0.053, 0.053] as const
    expect(scoreMeterPixel(0.99, 10, 1, t, 1)[3]).toBeLessThan(1)
    expect(scoreMeterPixel(0.99, 10, 1, t, 2)[3]).toBe(1)
    // An empty meter's track: 0.65 at 100, opaque at 200.
    expect(scoreMeterPixel(0.5, 10, 0, t, 1)[3]).toBeCloseTo(0.65)
    expect(scoreMeterPixel(0.5, 10, 0, t, 2)[3]).toBe(1)
  })
})
