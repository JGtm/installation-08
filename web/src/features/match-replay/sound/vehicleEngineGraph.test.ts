// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { FILM_RTPC_FEEDS, rtpcAt, rtpcSeries } from './vehicleEngineGraph'

describe('rtpcSeries — the graph math over a track', () => {
  it('a Ghost cruising forward at 9 u/s: forward rises at 1/5 per second (Envelope attack 5) to 1', () => {
    // 100 ms frames, 0.9 units per frame along heading 0.
    const samples = Array.from({ length: 101 }, (_, t) => ({ t, x: t * 0.9, y: 0, h: 0 }))
    const s = rtpcSeries(samples, 100, FILM_RTPC_FEEDS.ghost)
    const at1s = rtpcAt(s, 1_000)
    expect(at1s.veh_velocity_directional_forward).toBeCloseTo(0.2, 6)
    expect(rtpcAt(s, 10_000).veh_velocity_directional_forward).toBeCloseTo(1, 6)
    expect(at1s.veh_turn_desired_yaw).toBe(0) // not turning: inside the (-1, 1) dead zone
    expect(rtpcAt(s, -5)).toEqual({})
  })

  it('a Wasp moving sideways drives lateral, not longitudinal', () => {
    const samples = Array.from({ length: 31 }, (_, t) => ({ t, x: 0, y: t * 0.6, h: 0 }))
    const v = rtpcAt(rtpcSeries(samples, 100, FILM_RTPC_FEEDS.wasp), 3_000)
    expect(v.veh_velocity_directional_lateral).toBeCloseTo(1, 6)
    expect(v.veh_velocity_directional_longitudinal_normal).toBe(0)
  })

  it('families whose engine RTPCs need engine state drive nothing', () => {
    for (const f of ['warthog', 'mongoose', 'scorpion', 'chopper', 'banshee']) expect(FILM_RTPC_FEEDS[f]).toBeUndefined()
  })
})
