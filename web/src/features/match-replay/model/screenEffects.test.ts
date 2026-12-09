// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { isScreenEffectsSetting, screenEffectsScale } from './screenEffects'

describe('screenEffects', () => {
  it('the multiplier is the setting / 100, clamped', () => {
    expect(screenEffectsScale(100)).toBe(1)
    expect(screenEffectsScale(0)).toBe(0)
    expect(screenEffectsScale(40)).toBeCloseTo(0.4, 6)
    expect(screenEffectsScale(150)).toBe(1)
  })
  it('accepts 0 to 100 only', () => {
    expect(isScreenEffectsSetting(0)).toBe(true)
    expect(isScreenEffectsSetting(100)).toBe(true)
    expect(isScreenEffectsSetting(101)).toBe(false)
    expect(isScreenEffectsSetting(Number.NaN)).toBe(false)
  })
})