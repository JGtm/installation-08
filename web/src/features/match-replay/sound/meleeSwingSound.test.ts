// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { MeleeLibrary } from './reloadManifest'
import type { ReplaySoundEvent } from './replaySoundVariants'
import { withMeleeSwings } from './meleeSwingSound'

function swing(strike2 = true): MeleeLibrary {
  const m = new Map()
  m.set('4ff3937e', {
    strike1: { durationMs: 1000, sounds: [{ atMs: 0, stems: ['a1', 'a2'], gainDb: -2 }] },
    ...(strike2 ? { strike2: { durationMs: 1000, sounds: [{ atMs: 20, stems: ['b1'], gainDb: 0 }] } } : {}),
  })
  return m
}

describe('withMeleeSwings', () => {
  it('replaces a sword shot with its clip layers, offset from the shot', () => {
    const track: ReplaySoundEvent[] = [{ ms: 500, stem: 'hinf_energy_sword' }]
    const out = withMeleeSwings(track, swing(false))
    expect(out).toHaveLength(1)
    expect(out[0].ms).toBe(500)
    expect(out[0].stem).toBe('a1')
    expect(out[0].variants).toEqual(['a1', 'a2'])
    expect(out[0].gainDb).toBe(-2)
  })

  it('leaves a non-melee stem untouched', () => {
    const track: ReplaySoundEvent[] = [{ ms: 0, stem: 'hinf_br75' }]
    expect(withMeleeSwings(track, swing())).toEqual(track)
  })

  it('leaves a melee stem the library has nothing for untouched (dropped later by NO_SHIPPED_FALLBACK_SHOT_STEMS)', () => {
    const track: ReplaySoundEvent[] = [{ ms: 0, stem: 'hinf_gravity_hammer' }]
    expect(withMeleeSwings(track, swing())).toEqual(track)
  })

  it("plays the followed player's own swing (no place) from its first-person takes, everyone else's from the world ones", () => {
    const lib = new Map([['4ff3937e', {
      strike1: { durationMs: 1000, sounds: [{ atMs: 0, stems: ['w1'], gainDb: -5 }] },
      firstPerson: { strike1: { durationMs: 1000, sounds: [{ atMs: 0, stems: ['p1'], gainDb: -16 }, { atMs: 667, stems: ['p2'], gainDb: -13 }] } },
    }]]) as MeleeLibrary
    const own = withMeleeSwings([{ ms: 100, stem: 'hinf_energy_sword' }], lib)
    expect(own.map((e) => [e.ms, e.stem, e.gainDb])).toEqual([[100, 'p1', -16], [767, 'p2', -13]])
    const other = withMeleeSwings([{ ms: 100, stem: 'hinf_energy_sword', at: { x: 1, y: 2 }, gainDb: -3 }], lib)
    expect(other.map((e) => [e.stem, e.gainDb, e.at])).toEqual([['w1', -8, { x: 1, y: 2 }]])
  })

  it('without a library at all, returns the track unchanged', () => {
    const track: ReplaySoundEvent[] = [{ ms: 0, stem: 'hinf_energy_sword' }]
    expect(withMeleeSwings(track, undefined)).toEqual(track)
  })
})
