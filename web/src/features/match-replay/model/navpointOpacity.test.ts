// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'

import {
  applyNavpointOpacity,
  isNavpointOpacity,
  NAVPOINT_OPACITY_DEFAULT,
  NAVPOINT_OPACITY_GAME_DEFAULT,
  NAVPOINT_OPACITY_TOKEN,
  navpointOpacityCss,
  navpointOpacityFactor,
  navpointOpacityLabel,
  navpointOpacityOf,
} from './navpointOpacity'

afterEach(() => applyNavpointOpacity(NAVPOINT_OPACITY_DEFAULT))

describe('navpointOpacity (navpoint_opacity, HUD Marker Opacity)', () => {
  it("defaults to the viewer's 0.7, not the game's 1.0", () => {
    expect(NAVPOINT_OPACITY_DEFAULT).toBe(70)
    expect(NAVPOINT_OPACITY_GAME_DEFAULT).toBe(100)
    expect(navpointOpacityFactor()).toBe(0.7)
    expect(navpointOpacityLabel(NAVPOINT_OPACITY_DEFAULT)).toBe('0.7')
    expect(navpointOpacityLabel(100)).toBe('1.0')
    // The CSS fallback before any reader has written the token is the default too.
    expect(navpointOpacityCss()).toBe(`var(${NAVPOINT_OPACITY_TOKEN}, 0.7)`)
  })

  it('validates 0 to 100 and falls back to the default', () => {
    expect(isNavpointOpacity(0)).toBe(true)
    expect(isNavpointOpacity(100)).toBe(true)
    expect(isNavpointOpacity(105)).toBe(false)
    expect(isNavpointOpacity(-5)).toBe(false)
    expect(navpointOpacityOf(Number.NaN)).toBe(0.7)
    applyNavpointOpacity(150)
    expect(navpointOpacityFactor()).toBe(0.7)
  })

  it("multiplies into a layer's own fade, in the DOM and in the export", () => {
    applyNavpointOpacity(50)
    expect(document.documentElement.style.getPropertyValue(NAVPOINT_OPACITY_TOKEN)).toBe('0.5')
    expect(navpointOpacityFactor()).toBe(0.5)
    expect(navpointOpacityCss(0.4)).toBe(`calc(var(${NAVPOINT_OPACITY_TOKEN}, 0.7) * 0.400)`)
    expect(navpointOpacityCss(1)).toBe(`var(${NAVPOINT_OPACITY_TOKEN}, 0.7)`)
    // The export's mark opacity: the pad layer's fade times the setting.
    expect(Math.min(1, 0.4) * navpointOpacityFactor()).toBeCloseTo(0.2)
  })
})
