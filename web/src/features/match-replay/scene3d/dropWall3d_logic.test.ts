// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { WALL_OPENING_RAD, WALL_RADIUS_M } from '../layers/placementWall'
import { WALL_DISSOLVE_MS, WALL_RADIUS_U, WALL_RISE_MS, wallPhaseAt } from './dropWall3d_logic'

const FRAME_MS = 50

describe('wallPhaseAt — the barrier rises at its deployment and dissolves at its end', () => {
  const t0 = 100
  const end = 300
  const riseFrames = WALL_RISE_MS / FRAME_MS
  const dissolveFrames = WALL_DISSOLVE_MS / FRAME_MS

  it('shows nothing before the deployment', () => {
    expect(wallPhaseAt(t0, end, 99.9, FRAME_MS)).toBeNull()
  })

  it('rises from the ground over the rise, then stands whole', () => {
    expect(wallPhaseAt(t0, end, t0, FRAME_MS)).toEqual({ rise: 0, dissolve: 0 })
    expect(wallPhaseAt(t0, end, t0 + riseFrames / 2, FRAME_MS)?.rise).toBeCloseTo(0.5)
    expect(wallPhaseAt(t0, end, end, FRAME_MS)).toEqual({ rise: 1, dissolve: 0 })
  })

  it('dissolves after its end, then is gone', () => {
    expect(wallPhaseAt(t0, end, end + dissolveFrames / 2, FRAME_MS)?.dissolve).toBeCloseTo(0.5)
    expect(wallPhaseAt(t0, end, end + dissolveFrames, FRAME_MS)).toBeNull()
  })

  it('is a function of the frame alone', () => {
    const a = wallPhaseAt(t0, end, 150, FRAME_MS)
    wallPhaseAt(t0, end, 302, FRAME_MS)
    expect(wallPhaseAt(t0, end, 150, FRAME_MS)).toEqual(a)
  })
})

describe('WALL_RADIUS_U — the 2D ring radius in world units', () => {
  it('takes the 2D radius as meters: a 2.6 m chord, about 0.85 u, not 2.6 u', () => {
    expect(WALL_RADIUS_U).toBeCloseTo(WALL_RADIUS_M / 3.048)
    const chord = 2 * WALL_RADIUS_U * Math.sin(WALL_OPENING_RAD / 2)
    expect(chord * 3.048).toBeCloseTo(2.62, 1)
  })
})