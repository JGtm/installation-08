// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * An anchor's life opens at its read pose; without one (match 41be1009) at its first exchange's
 * initiate, the teleport less the warmup, and runs across the exchanges that follow.
 */
import { describe, expect, it } from 'vitest'

import { testReplayDoc } from '../test/testDoc'
import type { RiftStation } from './riftStations'
import { anchorLives, lifeAt } from './translocatorLives'

const station = (slot: number, t0: number, t1: number): RiftStation => ({ slot, t0, t1, x: 0, y: 0 })

describe('anchorLives', () => {
  it('without a read pose: from the first initiate (teleport less the warmup) to the last station of the run', () => {
    const doc = testReplayDoc({ frameCount: 2000 })
    const lives = anchorLives(doc, [station(512, 1332, 1491), station(512, 1492, 1595), station(512, 1596, 1881)], 6)
    expect(lives).toEqual([{ slot: 512, t0: 1326, t1: 1881 }])
    expect(lifeAt(lives, 512, 1326)).not.toBeNull()
    expect(lifeAt(lives, 512, 1325)).toBeNull()
  })

  it('with a read pose: from the pose, its stations not opened a second time', () => {
    const doc = testReplayDoc({ frameCount: 2000, riftPoses: [{ t: 100, slot: 3, x: 0, y: 0, z: 0 }] })
    const lives = anchorLives(doc, [station(3, 100, 199), station(3, 200, 400)], 6)
    expect(lives).toEqual([{ slot: 3, t0: 100, t1: 400 }])
  })
})
