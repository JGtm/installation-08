// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { combineScreenLayers, oddballPulseAge, oddballPulseAt, oddballPulseWeight } from './oddballPulse'

const DEFAULTS = { exposure: 1, shader: 1, blur: 1 }
/** Jordan's settings (Exposure 0, Full Screen Effects 0, Blur 0). */
const JORDAN = { exposure: 0, shader: 0, blur: 0 }

describe('oddballPulse', () => {
  it('follows the tag cubic: 1 at the start, 0 from 0.35 s', () => {
    expect(oddballPulseWeight(0)).toBe(1)
    expect(oddballPulseWeight(0.35)).toBe(0)
    expect(oddballPulseWeight(0.5)).toBe(0)
    expect(oddballPulseWeight(-0.1)).toBe(0)
    // x = 0.5: 1 - 0.846 / 4 - 0.154 / 8
    expect(oddballPulseWeight(0.175)).toBeCloseTo(1 - 0.2115 - 0.01925, 6)
  })

  it('restarts every second on the film clock', () => {
    expect(oddballPulseAge(3.1)).toBeCloseTo(0.1, 9)
    expect(oddballPulseAge(7)).toBe(0)
  })

  it('flashes x4 at the default Exposure, and not at all at 0', () => {
    expect(oddballPulseAt(0, DEFAULTS)!.stops).toBeCloseTo(2, 9)
    expect(oddballPulseAt(0, JORDAN)!.stops).toBe(0)
  })

  it('filters blue whatever the settings, lerping back to identity', () => {
    expect(oddballPulseAt(0, JORDAN)!.filter).toEqual([0.679, 0.693, 0.978])
    const mid = oddballPulseAt(0.175, JORDAN)!.filter
    expect(mid[0]).toBeCloseTo(0.753, 3)
    expect(mid[1]).toBeCloseTo(0.764, 3)
    expect(mid[2]).toBeCloseTo(0.983, 3)
    expect(oddballPulseAt(0.4, DEFAULTS)).toBeNull()
  })

  it('scales the vignette by Full Screen Effects and the blur by Blur', () => {
    const p = oddballPulseAt(0, { exposure: 1, shader: 0.5, blur: 0.5 })!
    expect(p.vignetteAlpha).toBeCloseTo(0.5, 9)
    expect(p.radialBlur).toBeCloseTo(-0.075, 9)
    expect(oddballPulseAt(0, JORDAN)!.vignetteAlpha).toBe(0)
  })

  it('folds layers: the largest boost, the darkest filter per channel', () => {
    expect(combineScreenLayers([null, null])).toBeNull()
    const out = combineScreenLayers([{ stops: 1, filter: [0.5, 1, 0.9] }, { stops: 2, filter: [0.7, 0.6, 1] }])!
    expect(out.stops).toBe(2)
    expect(out.filter).toEqual([0.5, 0.6, 0.9])
  })
})
