// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { headshotCategory, hitTickAt, prepareHud } from './hud3d_logic'
import { testReplayDoc } from '../test/testDoc'

describe('the hit tick\'s headshot state', () => {
  it('reads each hit\'s damage reporting modifier', () => {
    // The exe's set (0x140eb0e78): Headshot, and HeadshotMultiplier, WeakSpot, SweetHeat as critical.
    expect(['Headshot', 'HeadshotMultiplier', 'WeakSpot', 'SweetHeat'].map(headshotCategory)).toEqual([true, true, true, true])
    expect([undefined, 'None', 'SilentMelee', 'CollisionDamage', 'AttachedDamage', 'ChainedProjectile', 'VehicleTransferDamage']
      .map(headshotCategory)).toEqual([false, false, false, false, false, false, false])
  })

  it('shows a non-fatal headshot as a headshot, and a body hit as another hit', () => {
    const doc = testReplayDoc({
      frameIntervalMs: 100,
      tracks: [
        { slot: 512, xuid: 'A', team: 0, startFrame: 0, endFrame: 100, points: [{ t: 0, x: 0, y: 0 }, { t: 100, x: 0, y: 0 }] },
        { slot: 513, xuid: 'B', team: 1, startFrame: 0, endFrame: 100, points: [{ t: 0, x: 5, y: 0 }, { t: 100, x: 5, y: 0 }] },
      ],
      damages: [
        { t: 10, slot: 513, by: 512, category: 'Headshot' },
        { t: 20, slot: 513, by: 512 },
        { t: 30, slot: 513, by: 512, category: 'HeadshotMultiplier' },
      ],
    })
    const ticks = prepareHud(doc, 'A', []).hitTicks.get(512)
    expect(ticks?.headshot).toEqual([true, false, true])
    expect(hitTickAt(ticks, 1050)?.kind).toBe('headshot')
    expect(hitTickAt(ticks, 2050)?.kind).toBe('other')
  })
})
