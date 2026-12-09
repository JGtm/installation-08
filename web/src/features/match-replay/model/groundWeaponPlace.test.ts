// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests — groundWeaponPlace: a moved ground weapon is where its recorded motion puts it.
 *
 * THE WORKED CASE (Jordan's Solitude match eb7f2f94): a Shock Rifle on the Bottom Nest pad; a
 * plasma grenade detonates at frame 2282 (75.306 s), the rifle's first move is frame 2283, it comes
 * to rest in the corner and is picked up at frame 2379 (78.5 s) near (-17.5, -6.5, 80.7). Between
 * 2283 and its rest it must TRAVEL, not teleport. The fixture below keeps those frames and that
 * resting place; the pad place and the samples between are ILLUSTRATIVE (the first sample's real
 * position is not printed by any tool yet), not the film's values.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayGroundWeaponReady } from '@/lib/replay/replayNormalize'

import { groundWeaponMovingAt, groundWeaponPlaceAt } from './groundWeaponPlace'

const REST = { x: -17.5, y: -6.5, z: 80.7 }
const PAD = { x: -14.0, y: -9.0, z: 81.2 }

/** The rifle: first move at 2283, at rest by 2290 (illustrative), picked up at 2379. */
const RIFLE: Pick<ReplayGroundWeaponReady, 'x' | 'y' | 'z' | 'path'> = {
  ...REST,
  path: {
    t: [2283, 2284.5, 2287, 2290],
    x: [PAD.x, -15.0, -16.8, REST.x],
    y: [PAD.y, -8.2, -7.0, REST.y],
    z: [PAD.z, 81.6, 81.0, REST.z],
  },
}

describe('groundWeaponPlaceAt', () => {
  it('is at its first sample (the pad) before the motion starts', () => {
    expect(groundWeaponPlaceAt(RIFLE, 2282)).toEqual(PAD)
    expect(groundWeaponPlaceAt(RIFLE, 2283)).toEqual(PAD)
    expect(groundWeaponMovingAt(RIFLE, 2283)).toBe(false)
  })

  it('travels between the recorded samples, straight, during the motion', () => {
    expect(groundWeaponMovingAt(RIFLE, 2284)).toBe(true)
    // Two thirds of the way from 2283 to 2284.5.
    const at = groundWeaponPlaceAt(RIFLE, 2284)
    expect(at.x).toBeCloseTo(-14.0 + (-15.0 + 14.0) * (2 / 3))
    expect(at.y).toBeCloseTo(-9.0 + (-8.2 + 9.0) * (2 / 3))
    expect(at.z).toBeCloseTo(81.2 + (81.6 - 81.2) * (2 / 3))
    // On a sample exactly.
    expect(groundWeaponPlaceAt(RIFLE, 2287)).toEqual({ x: -16.8, y: -7.0, z: 81.0 })
    // Never a teleport: each film frame of the motion moves it by less than the whole way.
    const whole = Math.hypot(PAD.x - REST.x, PAD.y - REST.y)
    let prev = groundWeaponPlaceAt(RIFLE, 2283, { x: 0, y: 0, z: 0 })
    for (let f = 2283.25; f <= 2290; f += 0.25) {
      const next = groundWeaponPlaceAt(RIFLE, f)
      expect(Math.hypot(next.x - prev.x, next.y - prev.y)).toBeLessThan(whole / 2)
      prev = next
    }
  })

  it('is at its resting place from the last sample on, through the pickup', () => {
    expect(groundWeaponPlaceAt(RIFLE, 2290)).toEqual(REST)
    expect(groundWeaponPlaceAt(RIFLE, 2379)).toEqual(REST)
    expect(groundWeaponMovingAt(RIFLE, 2379)).toBe(false)
  })

  it('is always at its resting place without a recorded motion', () => {
    const still: Pick<ReplayGroundWeaponReady, 'x' | 'y' | 'z' | 'path'> = { ...REST }
    for (const f of [0, 2282, 2284, 2379]) expect(groundWeaponPlaceAt(still, f)).toEqual(REST)
    expect(groundWeaponMovingAt(still, 2284)).toBe(false)
    // A resting place without a height stays without one.
    expect(groundWeaponPlaceAt({ x: 1, y: 2, z: undefined }, 5)).toEqual({ x: 1, y: 2, z: undefined })
  })

  it('writes into the place it is given', () => {
    const out = { x: 0, y: 0, z: undefined as number | undefined }
    expect(groundWeaponPlaceAt(RIFLE, 2284, out)).toBe(out)
  })
})
