// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  FLAG_BOUNDARY_LAW as L,
  flagBoundaryAlpha,
  flagBoundaryBand,
  flagBoundaryDepth,
  flagBoundaryDims,
  flagBoundaryScan,
} from './flagBoundary3d'

describe('flagBoundaryDims', () => {
  it('runs 1.0 u above and 0.8 u below at radius 1.3 u (d5752b8c)', () => {
    const d = flagBoundaryDims()
    expect(d.radius).toBe(1.3)
    expect(d.up).toBeCloseTo(1.0, 6)
    expect(d.down).toBeCloseTo(0.8, 6)
  })
})

describe('flagBoundaryBand', () => {
  it('peaks at 1 where (gradlow + v) gradscl = 0.5', () => {
    const v = 0.5 / L.gradscl - L.gradlow
    expect(flagBoundaryBand(L, v)).toBeCloseTo(1, 6)
  })
  it('is near 0 at the top and the bottom (gradpow 12)', () => {
    expect(flagBoundaryBand(L, 0)).toBeLessThan(1e-3)
    expect(flagBoundaryBand(L, 1)).toBeLessThan(1e-3)
  })
})

describe('flagBoundaryScan', () => {
  it('reaches gradsint at a band center and scrolls with time', () => {
    expect(flagBoundaryScan(L, 0.5 / L.gradst, 0)).toBeCloseTo(L.gradsint, 6)
    // The band center moves up by gradscrl t / gradst.
    const t = 1
    expect(flagBoundaryScan(L, (0.5 + L.gradscrl * t) / L.gradst, t)).toBeCloseTo(L.gradsint, 6)
  })
})

describe('flagBoundaryDepth', () => {
  it('is Depthi at contact and 0 from 1/DepthMultiplier away', () => {
    expect(flagBoundaryDepth(L, 0)).toBeCloseTo(20, 6)
    expect(flagBoundaryDepth(L, 0.05)).toBeCloseTo(0, 6)
    expect(flagBoundaryDepth(L, 1)).toBe(0)
  })
})

describe('flagBoundaryAlpha', () => {
  it('adds gradint, scan, depth and the pattern, times the band', () => {
    const v = 0.5 / L.gradscl - L.gradlow
    const t = 0.3
    const scan = flagBoundaryScan(L, v, t)
    const want = (L.gradint + scan + 20 + (L.patb + scan) * 0.5) * flagBoundaryBand(L, v)
    expect(flagBoundaryAlpha(L, v, t, 0.5, 0)).toBeCloseTo(want, 6)
  })
})
