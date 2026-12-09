// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { compositeCoverLight } from './exportShieldScreen'

describe('compositeCoverLight (the HUD pass\'s cover then light, on the frame\'s pixels)', () => {
  it('an opaque cover replaces the scene with its color', () => {
    const frame = new Uint8ClampedArray([10, 200, 30, 255])
    compositeCoverLight(frame, new Uint8ClampedArray([120, 180, 240, 255]), null, 1)
    expect([...frame.slice(0, 3)]).toEqual([120, 180, 240])
  })

  it('light adds in LINEAR light: black plus srgb 128 light is 128, mid grey plus it is brighter than a sRGB sum would clip to', () => {
    const black = new Uint8ClampedArray([0, 0, 0, 255])
    compositeCoverLight(black, null, new Uint8ClampedArray([128, 128, 128, 255]), 1)
    expect(black[0]).toBe(128)
    const grey = new Uint8ClampedArray([128, 128, 128, 255])
    compositeCoverLight(grey, null, new Uint8ClampedArray([128, 128, 128, 255]), 1)
    // 2 x linear(0.502) = 0.432 linear = srgb 175, not the 255 an sRGB add would give.
    expect(grey[0]).toBeGreaterThan(170)
    expect(grey[0]).toBeLessThan(180)
  })

  it('a transparent cover and no light leave the frame as it is', () => {
    const frame = new Uint8ClampedArray([1, 2, 3, 255])
    compositeCoverLight(frame, new Uint8ClampedArray([255, 255, 255, 0]), new Uint8ClampedArray([255, 255, 255, 0]), 1)
    expect([...frame]).toEqual([1, 2, 3, 255])
  })
})
