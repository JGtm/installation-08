// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests: which of the CTF flag's per-variant effects a flag shows (its team's designator, neutral
 * without a team), which variants a film prepares, and the systems the banner dressing draws itself.
 */
import { describe, expect, it } from 'vitest'

import { testReplayDoc } from '../test/testDoc'
import { bannerDrawsSystem, flagVariantOf, NEUTRAL_FLAG_VARIANT, objectiveVariants } from './objectiveEffects3dModel'

describe('flagVariantOf', () => {
  it('names each team index by its designator hash, the emblem sheet order', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(flagVariantOf)).toEqual([
      '0299afaf', '6565cd0e', 'c12a4944', '316e3d17', '7eecd224', 'fa088d30', '36976ed7', '985cc25e',
    ])
  })

  it('is neutral for a flag of no team or an unknown one', () => {
    for (const team of [-1, 8, null, undefined, 1.5]) expect(flagVariantOf(team)).toBe(NEUTRAL_FLAG_VARIANT)
    expect(NEUTRAL_FLAG_VARIANT).toBe('f6bae26f')
  })
})

describe('objectiveVariants', () => {
  const track = (slot: number, xuid: string) => ({ slot, team: 0, xuid, startFrame: 0, endFrame: 100, points: [{ t: 0, x: 0, y: 0, z: 0 }, { t: 100, x: 4, y: 0, z: 0 }] })
  const span = (state: string, t0: number, t1: number, xuid: string | null) => ({ state, t0, t1, x: 0, y: 0, xuid })

  it("gives the flag's key the variants of its film's flag teams", () => {
    const doc = testReplayDoc({
      tracks: [track(512, 'A')],
      flagCarries: [
        { team: 0, spans: [span('carried', 20, 40, 'A')] },
        { team: 1, spans: [span('home', 0, 100, null)] },
      ],
      weaponChanges: [{ t: 20, slot: 512, kind: 'taken', w: '2a392328', k: 2 }],
    })
    expect(objectiveVariants(doc)).toEqual(new Map([['2a392328', ['0299afaf', '6565cd0e']]]))
  })

  it('is empty for a film without a flag', () => {
    expect(objectiveVariants(testReplayDoc({})).size).toBe(0)
  })
})

describe('bannerDrawsSystem', () => {
  it("leaves out the flag's cloth and emblem systems, on the flag only", () => {
    for (const p of ['89299b6f', 'e40c5d9f', '5653df7d']) expect(bannerDrawsSystem('2a392328', p)).toBe(true)
    expect(bannerDrawsSystem('2a392328', 'cb2f5c51')).toBe(false)
    expect(bannerDrawsSystem('0017592c', '89299b6f')).toBe(false)
  })
})
