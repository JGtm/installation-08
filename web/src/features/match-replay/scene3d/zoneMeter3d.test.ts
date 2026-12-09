// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { METER_STEPS, meterMaskPixels, meterStep } from './zoneMeter3d'

describe('zoneMeter3d', () => {
  it('steps the fill, 0 at rest', () => {
    expect(meterStep(null)).toBe(0)
    expect(meterStep(0)).toBe(0)
    expect(meterStep(0.001)).toBe(1)
    expect(meterStep(0.5)).toBe(METER_STEPS / 2)
    expect(meterStep(1.2)).toBe(METER_STEPS)
  })

  it('shows a pixel while its sweep (blue) is within the fill, in its own alpha', () => {
    // Three pixels: sweep 0 (12 o'clock), sweep half, sweep full; the last one transparent.
    const src = new Uint8ClampedArray([255, 0, 0, 200, 255, 0, 128, 255, 255, 0, 255, 0])
    const out = new Uint8ClampedArray(src.length)
    meterMaskPixels(src, METER_STEPS / 2, out)
    expect([out[3], out[7], out[11]]).toEqual([200, 0, 0])
    meterMaskPixels(src, METER_STEPS, out)
    expect([out[3], out[7], out[11]]).toEqual([200, 255, 0])
    meterMaskPixels(src, 0, out)
    expect([out[3], out[7], out[11]]).toEqual([0, 0, 0])
  })
})
