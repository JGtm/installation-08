// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * filmMixTrims.test.ts — the four by-ear mix trims reach their target and nothing else, and an
 * empty table changes nothing (at the function and at the shot and bounce builders).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { testReplayDoc } from '../test/testDoc'
import { FILM_MIX_TRIMS, filmMixTrimDb, type FilmMixTrim } from './filmMixTrims'
import type { FootstepManifest } from './footstepManifest'
import { withGameShots } from './gameShotSound'
import { grenadeSoundEvents } from './grenadeSound'
import { soundLayersOf } from './layeredSound'

// The builders read the table through the module; this switch hands them the real table or an empty one.
const table = vi.hoisted(() => ({ empty: false }))
vi.mock('./filmMixTrims', async (importOriginal) => {
  const real = await importOriginal<typeof import('./filmMixTrims')>()
  return {
    ...real,
    filmMixTrimDb: (target: Parameters<typeof real.filmMixTrimDb>[0], trims?: readonly FilmMixTrim[]) =>
      real.filmMixTrimDb(target, trims ?? (table.empty ? [] : real.FILM_MIX_TRIMS)),
  }
})

beforeEach(() => {
  table.empty = false
})

describe('filmMixTrimDb', () => {
  it('holds exactly the four trims', () => {
    expect(FILM_MIX_TRIMS.map((t) => [t.name, t.db])).toEqual([
      ['s7-first-person-fire', 2],
      ['m41-first-person-fire', 2],
      ['rocket-blast-debris', -6],
      ['grenade-bounces', -4],
    ])
  })

  it('trims the S7 and M41 first-person shots +2 dB, and not their third-person shots or the Bandit', () => {
    expect(filmMixTrimDb({ at: 'shot', weapon: 'hinf_s7_sniper', firstPerson: true })).toBe(2)
    expect(filmMixTrimDb({ at: 'shot', weapon: 'hinf_m41_spnkr', firstPerson: true })).toBe(2)
    expect(filmMixTrimDb({ at: 'shot', weapon: 'hinf_s7_sniper', firstPerson: false })).toBe(0)
    expect(filmMixTrimDb({ at: 'shot', weapon: 'hinf_m41_spnkr', firstPerson: false })).toBe(0)
    expect(filmMixTrimDb({ at: 'shot', weapon: 'hinf_bandit', firstPerson: true })).toBe(0)
  })

  it('trims only the rocket blast layers longer than 2.5 s, -6 dB', () => {
    expect(filmMixTrimDb({ at: 'layer', stem: 'explosion_rocket', durationMs: 2900 })).toBe(-6)
    expect(filmMixTrimDb({ at: 'layer', stem: 'explosion_rocket', durationMs: 7100 })).toBe(-6)
    expect(filmMixTrimDb({ at: 'layer', stem: 'explosion_rocket', durationMs: 920 })).toBe(0)
    expect(filmMixTrimDb({ at: 'layer', stem: 'explosion_rocket', durationMs: undefined })).toBe(0)
    expect(filmMixTrimDb({ at: 'layer', stem: 'explosion_frag', durationMs: 7100 })).toBe(0)
    // The rocket stem as a whole event is not trimmed: only its layers are.
    expect(filmMixTrimDb({ at: 'event', stem: 'explosion_rocket' })).toBe(0)
  })

  it('trims the four bounce stems -4 dB and nothing else', () => {
    for (const stem of ['bounce_frag', 'bounce_plasma', 'bounce_dynamo', 'bounce_spike']) {
      expect(filmMixTrimDb({ at: 'event', stem })).toBe(-4)
      expect(filmMixTrimDb({ at: 'layer', stem, durationMs: 9000 })).toBe(0)
    }
    expect(filmMixTrimDb({ at: 'event', stem: 'foot_step' })).toBe(0)
    expect(filmMixTrimDb({ at: 'event', stem: 'explosion_frag' })).toBe(0)
  })

  it('an empty table trims nothing', () => {
    const targets = [
      { at: 'shot', weapon: 'hinf_s7_sniper', firstPerson: true },
      { at: 'shot', weapon: 'hinf_m41_spnkr', firstPerson: true },
      { at: 'layer', stem: 'explosion_rocket', durationMs: 7100 },
      { at: 'event', stem: 'bounce_frag' },
    ] as const
    for (const t of targets) expect(filmMixTrimDb(t, [])).toBe(0)
  })
})

describe('the rocket blast layers carry their length from the manifest', () => {
  it('reads durationMs per layer, so the long debris layers are found at load', () => {
    const layers = soundLayersOf({
      sounds: {
        explosion_rocket: {
          layers: [
            { files: ['a_t0.ogg', 'a_t1.ogg'], offsetMs: 0, durationMs: 600, gainDb: 0 },
            { file: 'tail.ogg', offsetMs: 0, durationMs: 920, gainDb: 0 },
            { files: ['d_t0.ogg', 'd_t1.ogg'], offsetMs: 0, durationMs: 4100, gainDb: -3 },
          ],
        },
      },
    }).get('explosion_rocket')!
    expect(layers.map((l) => filmMixTrimDb({ at: 'layer', stem: 'explosion_rocket', durationMs: l.durationMs }))).toEqual([0, 0, -6])
  })
})

describe('at the shot builder', () => {
  const take = (n: number, gainDb: number) => ({ file: `foot_${n}.ogg`, media: n, durationMs: 1000, gainDb, falloff: '' })
  const third = { takes: [take(1, 0)], layers: [[0]] }
  const first = { takes: [{ ...take(2, 13), busDb: -20 }, take(3, -8)], layers: [[0], [1]] }
  const manifest: FootstepManifest = {
    version: 3,
    feet: {},
    movement: {},
    shots: { hinf_s7_sniper: third, hinf_m41_spnkr: third, hinf_bandit: third },
    shotsFirstPerson: { hinf_s7_sniper: first, hinf_m41_spnkr: first, hinf_bandit: first },
    falloffs: {},
  }
  const gains = (stem: string, placed: boolean) =>
    withGameShots([{ ms: 0, stem, ...(placed ? { at: { x: 1, y: 0 } } : {}) }], manifest).map((e) => e.gainDb)

  it('raises every first-person layer of the S7 and M41 by 2 dB, and leaves the Bandit and third person alone', () => {
    const fp = (stem: string) => {
      table.empty = true
      const base = gains(stem, false)
      table.empty = false
      return [base, gains(stem, false)] as const
    }
    for (const stem of ['hinf_s7_sniper', 'hinf_m41_spnkr']) {
      const [base, trimmed] = fp(stem)
      expect(trimmed).toHaveLength(2)
      trimmed.forEach((g, i) => expect(g! - base[i]!).toBeCloseTo(2, 9))
    }
    const [bBase, bTrim] = fp('hinf_bandit')
    expect(bTrim).toEqual(bBase)
    for (const stem of ['hinf_s7_sniper', 'hinf_m41_spnkr', 'hinf_bandit']) {
      table.empty = true
      const base = gains(stem, true)
      table.empty = false
      expect(gains(stem, true)).toEqual(base)
    }
  })
})

describe('at the bounce builder', () => {
  const z = [3, 2.9, 2.7, 2.5, 2.6, 2.65, 2.6, 2.55, 2.5, 2.52, 2.53, 2.52, 2.53, 2.52, 2.53]
  const cm = z.map((v) => Math.round(v * 100))
  const fullRate = {
    t: z.map((_, i) => (i === 0 ? 0 : 100)),
    x: z.map((_, i) => (i === 0 ? 0 : 100)),
    y: z.map((_, i) => (i === 0 ? 500 : 0)),
    z: cm.map((v, i) => (i === 0 ? v : v - cm[i - 1])),
  }
  const doc = (rank: number) =>
    testReplayDoc({
      frameIntervalMs: 100,
      frameCount: 50,
      tracks: [{ slot: 1, team: 0, xuid: 'A', startFrame: 0, endFrame: 40, points: [{ t: 0, x: 3, y: 4, h: 0 }] }],
      grenades: [{ t: 0, i: 0, s: 'thrown', slot: 1, rank, x: 0, y: 5, proj: 0 }],
      projectiles: [{ t0: 0, p: [[0, 0, 5], [14, 14, 5]], z: [3, 2.53], detoT: 14, detoX: 14, detoY: 5, fullRate }],
    } as unknown as Partial<ReplayDocument>)

  it('gives each bounce -4 dB, leaves the blast alone, and an empty table adds no gain at all', () => {
    const d = doc(0)
    const out = grenadeSoundEvents(d, [])
    const bounces = out.filter((e) => e.stem === 'bounce_frag')
    expect(bounces.length).toBeGreaterThan(0)
    for (const b of bounces) expect(b.gainDb).toBe(-4)
    for (const e of out.filter((e) => !e.stem.startsWith('bounce_'))) expect(e.gainDb).toBeUndefined()
    table.empty = true
    const untrimmed = grenadeSoundEvents(d, [])
    expect(untrimmed.filter((e) => e.stem === 'bounce_frag').every((e) => !('gainDb' in e))).toBe(true)
  })
})
