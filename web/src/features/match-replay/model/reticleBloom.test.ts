// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { errorFractionAt, penaltyValue } from './reticleBloom'
import type { PenaltyFunction } from './reticleScreens'

// The Plasma Pistol's barrel 0 firing penalty function (weap c3542946, `libtool tag c3542946 -grep
// error`): a multi-spline on [0.45, 0.525], two linear pieces, the first 0.352 x + 0.578 up to 0.606.
const PP: PenaltyFunction = { type: 8, min: 0.45, max: 0.525, curves: [[{ end: 0.606, coefs: [0.352, 0.578] }, { end: 3.4028234663852886e38, coefs: [0.4, 0.5] }]] }
const PP_DECEL = 1 / 0.375

describe('penaltyValue', () => {
  it('evaluates a multi-spline over its output range', () => {
    expect(penaltyValue(PP, 0)).toBeCloseTo(0.45 + 0.075 * 0.578, 6)
    expect(penaltyValue(PP, 0.5)).toBeCloseTo(0.45 + 0.075 * (0.352 * 0.5 + 0.578), 6)
  })
  it('adds nothing without a function', () => {
    expect(penaltyValue(undefined, 0.3)).toBe(0)
  })
})

describe('errorFractionAt', () => {
  it('is 0 at rest and grows with each shot, clamped to 1', () => {
    expect(errorFractionAt([], 5, PP_DECEL, PP)).toBe(0)
    const one = errorFractionAt([{ s: 1, crouched: false }], 1, PP_DECEL, PP)
    expect(one).toBeCloseTo(penaltyValue(PP, 0), 6)
    const two = errorFractionAt([{ s: 1, crouched: false }, { s: 1.1, crouched: false }], 1.1, PP_DECEL, PP)
    expect(two).toBeGreaterThan(one)
    expect(two).toBeLessThanOrEqual(1)
  })
  it('decays at the deceleration rate and floors at 0', () => {
    const at = (t: number) => errorFractionAt([{ s: 1, crouched: false }], t, PP_DECEL, PP)
    expect(at(1.1)).toBeCloseTo(at(1) - 0.1 * PP_DECEL, 6)
    expect(at(2)).toBe(0)
  })
  it('ignores shots after now', () => {
    expect(errorFractionAt([{ s: 3, crouched: false }], 2, PP_DECEL, PP)).toBe(0)
  })
  it('uses the crouched function for a crouched shot (none: adds nothing)', () => {
    expect(errorFractionAt([{ s: 1, crouched: true }], 1, PP_DECEL, PP, undefined)).toBe(0)
  })
})
