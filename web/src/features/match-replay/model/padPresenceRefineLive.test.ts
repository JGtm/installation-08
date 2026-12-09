// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * padPresenceRefineLive.test.ts — `padPresenceRefiner` equals `refinePadPresence` at every live
 * update (tracks that grow, a life appended, a life replaced), and after tracks shrink.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayTrackReady, ReplayWeaponPadReady } from '../../../lib/replay/replayNormalize'
import { padPresenceRefiner, refinePadPresence } from './padPresenceRefine'

/** A track walking along y = `y` from x = `x0`, one unit per frame, frames `from` to `to`. */
function walk(slot: number, y: number, x0: number, from: number, to: number): ReplayTrackReady {
  return {
    slot,
    points: Array.from({ length: to - from + 1 }, (_, i) => ({ t: from + i, x: x0 + i, y, h: 0 })),
  } as unknown as ReplayTrackReady
}

const pads: ReplayWeaponPadReady[] = [
  { x: 10, y: 0, z: 0, weapon: '0xA', spawns: [0], presence: [{ t0: 0, tLow: 2, tHigh: 30 }, { t0: 40, tLow: 45, tHigh: 90 }] },
  { x: 60, y: 5, z: 0, weapon: '0xB', spawns: [0], presence: [{ t0: 0, tLow: 0, tHigh: 70 }] },
] as unknown as ReplayWeaponPadReady[]

describe('padPresenceRefiner', () => {
  it('each update equals the whole refinement', () => {
    const a = walk(1, 0, 0, 0, 20)
    const b = walk(2, 30, 0, 0, 20)
    const steps: ReplayTrackReady[][] = [
      [a, b],
      // b's open life grows toward pad 2's y (still far), a untouched.
      [a, walk(2, 30, 0, 0, 50)],
      // A new life on slot 1 crosses pad 1 inside its second window, and one crosses pad 2.
      [a, walk(2, 30, 0, 0, 50), walk(1, 0, -50, 50, 100), walk(3, 5, 0, 55, 80)],
      // The last life replaced: it no longer reaches pad 2.
      [a, walk(2, 30, 0, 0, 50), walk(1, 0, -50, 50, 100), walk(3, 40, 0, 55, 80)],
      // Shrunk: rebuilt whole.
      [a],
    ]
    const refiner = padPresenceRefiner()
    for (const tracks of steps) {
      expect(refiner.refine(pads, tracks)).toEqual(refinePadPresence(pads, tracks))
    }
  })
})
