// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests — padGrappleTake: a pad whose object a grapple takes is empty from the attach, on the values
 * of 2b58d3c0 (Recharge): the Shock Rifle's pad (index 3), its occupation [1132, 1738] dated by the
 * native pickup at 1535, the hook's attach at 1515.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady, ReplayWeaponPadReady } from '../../../lib/replay/replayNormalize'
import { applyGrapplePadTakes, sameWeapon } from './padGrappleTake'
import { PAD_BETWEEN_FRAMES } from './padPresenceRefine'
import { padStateAt } from './weaponPadTime'

function rifle(tLow: number, tHigh: number): ReplayWeaponPadReady {
  return { x: 16.129517, y: -13.704956, z: 4.4937134, weapon: '0x1A22FEE6', spawns: [0], presence: [{ t0: 0, tLow, tHigh }] }
}

const other: ReplayWeaponPadReady = { x: 13.537231, y: 1.526123, z: 4.9362183, weapon: '0x3E070217', spawns: [0], presence: [{ t0: 0, tLow: 4163, tHigh: 4178 }] }

const lines = [
  { slot: 512, t0: 1511, t1: 1535, ax: 16.13, ay: -13.7, az: 4.49, item: { obj: 1405, w: '1a22fee6', ta: 1515 } },
] as ReplayDocumentReady['grappleLines']

describe('applyGrapplePadTakes', () => {
  it('empties the pad at the attach, not at the pickup', () => {
    const dated = rifle(1535, 1535 + PAD_BETWEEN_FRAMES)
    const [, out] = applyGrapplePadTakes([other, dated], lines)
    expect(out.presence[0].tLow).toBe(1515)
    expect(padStateAt(out, 1514)).toBe('full')
    expect(padStateAt(out, 1516)).toBe('empty')
    expect(padStateAt(dated, 1516)).toBe('full')
  })

  it('dates an undated window that holds the attach', () => {
    const [out] = applyGrapplePadTakes([rifle(1132, 1738)], lines)
    expect(out.presence[0]).toEqual({ t0: 0, tLow: 1515, tHigh: 1515 + PAD_BETWEEN_FRAMES })
  })

  it('never moves an end later, and leaves other pads and pulls toward a point alone', () => {
    const early = [rifle(1400, 1400 + PAD_BETWEEN_FRAMES)]
    expect(applyGrapplePadTakes(early, lines)).toBe(early)
    const pads = [other, rifle(1535, 1535 + PAD_BETWEEN_FRAMES)]
    const point = [{ slot: 512, t0: 1511, t1: 1535, ax: 16.13, ay: -13.7, az: 4.49 }] as ReplayDocumentReady['grappleLines']
    expect(applyGrapplePadTakes(pads, point)).toBe(pads)
    expect(applyGrapplePadTakes(pads, undefined)).toBe(pads)
    expect(applyGrapplePadTakes(pads, lines)[0]).toBe(other)
  })

  it('reads one weapon under its two spellings', () => {
    expect(sameWeapon('0x1A22FEE6', '1a22fee6')).toBe(true)
    expect(sameWeapon('0x1A22FEE6', '3e070217')).toBe(false)
  })
})
