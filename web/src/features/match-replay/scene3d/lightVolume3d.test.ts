// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { exposureShare, type LightVolume, withColorOverride } from './lightVolume3d'
import { shieldExposure } from './shieldGenerator3d'

const volume = (extra: Partial<LightVolume>) => ({ ...extra }) as LightVolume

describe('exposureShare', () => {
  it('takes the tag share with manual exposure, all of the view exposure without', () => {
    // The pad cone (efge 48e03d70, 507d2751): manual exposure, a quarter of the view's.
    expect(exposureShare(volume({ manualExposure: true, exposureAmount: 0.25 }))).toBe(0.25)
    expect(exposureShare(volume({ manualExposure: false, exposureAmount: 0.25 }))).toBe(1)
    expect(exposureShare(volume({}))).toBe(1)
  })
  it('scales the color so the output pass ends at lerp(c, c * exposure, share)', () => {
    const view = 1.15
    expect(shieldExposure(0.25, view) * view).toBeCloseTo(1 + (view - 1) * 0.25)
    expect(shieldExposure(1, view)).toBe(1)
  })
})

describe('withColorOverride', () => {
  const color = { constant: 0, from: [1, 1, 1] as [number, number, number], to: [0.5, 0.5, 0.5] as [number, number, number] }
  it('replaces the profile color with the slot its mode names (be3a4833: Color Override 1)', () => {
    const v = withColorOverride(volume({ colorOverrideMode: 1, profileColor: color }), [[0.2, 0.4, 0.8], null])
    expect(v.profileColor.from).toEqual([0.2, 0.4, 0.8])
    expect(v.profileColor.to).toEqual([0.2, 0.4, 0.8])
  })
  it('multiplies with tintInsteadOfReplace, and keeps the color without a given slot', () => {
    const v = withColorOverride(volume({ colorOverrideMode: 1, tintInsteadOfReplace: true, profileColor: color }), [[0.2, 0.4, 0.8], null])
    expect(v.profileColor.to).toEqual([0.1, 0.2, 0.4])
    const kept = volume({ colorOverrideMode: 2, profileColor: color })
    expect(withColorOverride(kept, [[0.2, 0.4, 0.8], null])).toBe(kept)
    expect(withColorOverride(volume({ profileColor: color }), [[0.2, 0.4, 0.8], null]).profileColor.from).toEqual([1, 1, 1])
  })
})