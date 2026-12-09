// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { MEDAL_FEED, killBandAt } from './medalFeed'
import { hudOpacityAlpha, isHudOpacity } from './hudOpacity'

describe('MEDAL_FEED (cusc c3e4d873)', () => {
  it('anchors the list right edge 400 left of center and its top 210 above it', () => {
    // 120 padding + 900 margin + 500 wide = 1520; 1920 - 1520 = 400. Top 870; 1080 - 870 = 210.
    expect(MEDAL_FEED.rightOfCenter).toBe(400)
    expect(MEDAL_FEED.aboveCenter).toBe(210)
    expect(MEDAL_FEED.scoreInsetRight).toBe(103)
  })
})

describe('killBandAt (overlay animation #0e7460d1 on #7580073d)', () => {
  it('wipes in from the left over the first 133 ms of 1000', () => {
    expect(killBandAt(0)).toBeNull()
    const half = killBandAt(0.0665)!
    expect(half.scaleX).toBeCloseTo(0.5)
    expect(half.pivotX).toBe(0)
    expect(half.opacity).toBeCloseTo(0.45)
    const full = killBandAt(0.133)!
    expect(full.scaleX).toBeCloseTo(1)
    expect(full.opacity).toBeCloseTo(0.6)
  })

  it('wipes out to the right and is gone from 267 on', () => {
    const out = killBandAt(0.2)!
    expect(out.pivotX).toBe(1)
    expect(out.scaleX).toBeCloseTo(0.5)
    expect(killBandAt(0.267)).toBeNull()
    expect(killBandAt(0.9)).toBeNull()
  })
})

describe('hudOpacity (hud_opacity 0x59)', () => {
  it('reads the setting in hundredths, held to 0..1', () => {
    expect(hudOpacityAlpha(100)).toBe(1)
    expect(hudOpacityAlpha(50)).toBe(0.5)
    expect(hudOpacityAlpha(200)).toBe(1)
    expect(hudOpacityAlpha(0)).toBe(0)
    expect(isHudOpacity(200)).toBe(true)
    expect(isHudOpacity(205)).toBe(false)
    expect(isHudOpacity(-5)).toBe(false)
  })
})
