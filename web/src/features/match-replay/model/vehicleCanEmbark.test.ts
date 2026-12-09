// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vehicleCanEmbark.test.ts — a family-less track carries riders only when its chassis is a known
 * seat (the Shade Turret emplacement c52938d3); any other unresolved chassis stays refused.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayVehicleTrackReady } from '../../../lib/replay/replayNormalize'
import { vehicleCanEmbark } from './vehiclesLayer'

const track = (over: Partial<ReplayVehicleTrackReady>): ReplayVehicleTrackReady =>
  ({ slot: 1, gen: 1, t0: 0, t1: 100, t1max: 100, samples: [], rides: [], ...over }) as unknown as ReplayVehicleTrackReady

describe('vehicleCanEmbark', () => {
  it('seats the family-less Shade Turret emplacement, refuses other family-less chassis', () => {
    expect(vehicleCanEmbark(track({ chassis: 'c52938d3' }))).toBe(true)
    expect(vehicleCanEmbark(track({ chassis: 'C52938D3' }))).toBe(true)
    expect(vehicleCanEmbark(track({ chassis: 'deadbeef' }))).toBe(false)
    expect(vehicleCanEmbark(track({}))).toBe(false)
    expect(vehicleCanEmbark(track({ family: 'ghost' }))).toBe(true)
  })
})
