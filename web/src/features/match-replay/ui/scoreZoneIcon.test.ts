// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { ZONE_ICON_CANVAS, zoneIconShapes } from './scoreZoneIcon'

describe('scoreZoneIcon', () => {
  it('sizes the enemy and neutral diamond and its ring from the area list screen', () => {
    const { fill, ring } = zoneIconShapes(false)
    expect(fill).toEqual({ round: false, r: 35 })
    expect(ring).toEqual({ round: false, r: 40 })
  })
  it('rounds the friendly room into its inscribed circle, the ring 5 units out', () => {
    const { fill, ring } = zoneIconShapes(true)
    expect(fill.round).toBe(true)
    expect(fill.r).toBeCloseTo(90 / Math.SQRT2 / 2, 5)
    expect(ring.round).toBe(true)
    expect(ring.r).toBeCloseTo(100 / Math.SQRT2 / 2, 5)
  })
  it('keeps the outermost stroke inside the icon canvas', () => {
    // The capturing outline (14, outside) around the diamond is the widest mark.
    const { fill } = zoneIconShapes(false)
    expect(fill.r + 14 * Math.SQRT2).toBeLessThanOrEqual(ZONE_ICON_CANVAS / 2)
  })
})
