// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * grenadeSound.test.ts — the explosion of a grenade (the only sound this file still builds: the
 * throw's gesture is the universal rig clip's own sound events, played by `throwGruntEvents` /
 * `throwFoleyEvents` in `grenadeGruntSound.ts`, 2026-12-07). A grenade of a known rank with no
 * flight end (no projectile tied to it) sounds nothing here.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { testReplayDoc } from '../test/testDoc'
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import type { ReplayKill } from '../model/killFeedLogic'
import {
  BOUNCE_SOUND_STEMS,
  flightBounces,
  FUSE_CUT_FADE_MS,
  FUSE_PLAYER_SOUND_STEMS,
  FUSE_SOUND_STEMS,
  FUSE_TIMER_MS,
  grenadeSoundEvents,
  isKnownGrenadeRank,
} from './grenadeSound'
import { filmMixTrimDb } from './filmMixTrims'
import { soundEnvelopeOf, soundShapeOf } from './replayAudio'
import { layerPlaceOf, soundLayersOf } from './layeredSound'
import { buildSoundTimeline, type ReplaySoundEvent } from './replaySound'

function doc(over: Partial<ReplayDocument> = {}) {
  return testReplayDoc({
    frameIntervalMs: 100,
    frameCount: 50,
    tracks: [{ slot: 1, team: 0, xuid: 'A', startFrame: 0, endFrame: 40, points: [{ t: 0, x: 3, y: 4, h: 0 }] }],
    grenades: [{ t: 0, i: 0, s: 'thrown', slot: 1, rank: 0, x: 3, y: 4 }],
    ...over,
  })
}

describe('grenadeSoundEvents', () => {
  it('a throw with no flight end sounds nothing (the gesture moved to grenadeGruntSound.ts)', () => {
    expect(grenadeSoundEvents(doc(), [], null)).toEqual([])
    expect(grenadeSoundEvents(doc(), [], 'A')).toEqual([])
  })
})

describe('a grenade kill blast has a place, so its distance bands hold', () => {
  // The Plasma's close crackle pool (38aa225e, attenuation 20206ce7: full 0..2, silent past 5)
  // and its far layer (313ed92b, 0f5dea7a: 18.08..100), read with `libtool sound -attenuation`.
  const plasma = soundLayersOf({
    sounds: {
      explosion_plasma: {
        layers: [
          { file: '38aa225e.ogg', offsetMs: 0, gainDb: 10, falloff: '20206ce7' },
          { file: '313ed92b.ogg', offsetMs: 0, gainDb: 0, falloff: '0f5dea7a' },
        ],
      },
    },
    falloffs: {
      '20206ce7': { volume: [[0, 0, 9], [2, 0, 2], [5, -1, 9], [15, -1, 4]] },
      '0f5dea7a': { volume: [[0, -1, 9], [18.08, -1, 6], [30.15, 0, 7], [100, -1, 4]] },
    },
  }).get('explosion_plasma')!
  const crackleGainAt = (listener: { x: number; y: number }, e: ReplaySoundEvent) =>
    layerPlaceOf({ ...listener, heading: 0 }, e, plasma[0])?.gain

  const victim = { slot: 2, team: 1, xuid: 'V', startFrame: 0, endFrame: 21, points: [{ t: 0, x: 40, y: 50, h: 0 }] }
  const plasmaKill = {
    replayMs: 2100,
    xuid: 'A',
    victimXuid: 'V',
    weaponKey: '',
    weaponImageUrl: '/static/weapons-assets/plasma-grenade/jeu/killfeed-47.png',
    medals: [],
  } as unknown as ReplayKill
  const grenadeOnly = { weapon: false, grenade: true, melee: false, equipment: false, objective: false, announcer: false }
  const blasts = (d: ReplayDocumentReady) =>
    buildSoundTimeline(d, [plasmaKill], grenadeOnly).filter((e) => e.stem === 'explosion_plasma')

  it('paired with its flight end: one blast, at the kill time, at the flight end place and height', () => {
    const d = doc({
      tracks: [doc().tracks[0], victim],
      grenades: [{ t: 0, i: 0, s: 'thrown', slot: 1, rank: 1, x: 3, y: 4, proj: 0 }],
      projectiles: [{ t0: 0, p: [[0, 3, 4], [20, 10, 10]], z: [1, 2.5], detoT: 20, detoX: 10, detoY: 10 }],
    } as Partial<ReplayDocument>)
    const out = blasts(d)
    expect(out).toHaveLength(1)
    expect(out[0].ms).toBe(2100)
    expect(out[0].at).toEqual({ x: 10, y: 10, z: 2.5 })
    expect(crackleGainAt({ x: 30, y: 10 }, out[0])).toBe(0)
    expect(crackleGainAt({ x: 11, y: 10 }, out[0])).toBeGreaterThan(0)
  })

  it('with no flight end: the blast sounds at the victim (INFERRED), never positionless', () => {
    const d = doc({ tracks: [doc().tracks[0], victim], grenades: [] })
    const out = blasts(d)
    expect(out).toHaveLength(1)
    expect(out[0].at).toEqual({ x: 40, y: 50 })
    expect(crackleGainAt({ x: 60, y: 50 }, out[0])).toBe(0)
  })
})

describe('grenade bounces from the full-rate flight', () => {
  // A synthetic path: falls, bounces at k=3, falls again, bounces at k=8, then rests with 1 cm jitter.
  const z = [3, 2.9, 2.7, 2.5, 2.6, 2.65, 2.6, 2.55, 2.5, 2.52, 2.53, 2.52, 2.53, 2.52, 2.53]
  const flight = { t: z.map((_, i) => i), x: z.map((_, i) => i), y: z.map(() => 5), z }

  it('finds the two height reversals and nothing in the rest jitter', () => {
    const b = flightBounces(flight, 100)
    expect(b.map((e) => e.ms)).toEqual([300, 800])
    expect(b[0]).toEqual({ ms: 300, x: 3, y: 5, z: 2.5 })
  })

  it('stops at the detonation frame', () => {
    expect(flightBounces(flight, 100, 5).map((e) => e.ms)).toEqual([300])
  })

  it('schedules each bounce as a world sound at its place, stem by rank, before the blast', () => {
    // Raw full-rate columns: t in ms deltas, x/y/z in centi-unit deltas (decodeFullRateFlight).
    const cm = z.map((v) => Math.round(v * 100))
    const fullRate = {
      t: z.map((_, i) => (i === 0 ? 0 : 100)),
      x: z.map((_, i) => (i === 0 ? 0 : 100)),
      y: z.map((_, i) => (i === 0 ? 500 : 0)),
      z: cm.map((v, i) => (i === 0 ? v : v - cm[i - 1])),
    }
    const d = doc({
      grenades: [{ t: 0, i: 0, s: 'thrown', slot: 1, rank: 3, x: 0, y: 5, proj: 0 }],
      projectiles: [{ t0: 0, p: [[0, 0, 5], [14, 14, 5]], z: [3, 2.53], detoT: 14, detoX: 14, detoY: 5, fullRate }],
    } as unknown as Partial<ReplayDocument>)
    const bounces = grenadeSoundEvents(d, []).filter((e) => e.stem === BOUNCE_SOUND_STEMS[3])
    // The bounces' by-ear mix trim (filmMixTrims.ts) is their only gain.
    const gainDb = filmMixTrimDb({ at: 'event', stem: 'bounce_spike' })
    expect(bounces).toEqual([
      { ms: 300, stem: 'bounce_spike', at: { x: 3, y: 5, z: 2.5 }, gainDb },
      { ms: 800, stem: 'bounce_spike', at: { x: 8, y: 5, z: 2.5 }, gainDb },
    ])
  })
})

describe('the Plasma fuse whine', () => {
  const z = [3, 2.9, 2.7, 2.5, 2.6, 2.65, 2.6, 2.55, 2.5, 2.52, 2.53, 2.52, 2.53, 2.52, 2.53]
  const cm = z.map((v) => Math.round(v * 100))
  const fullRate = {
    t: z.map((_, i) => (i === 0 ? 0 : 100)),
    x: z.map((_, i) => (i === 0 ? 0 : 100)),
    y: z.map((_, i) => (i === 0 ? 500 : 0)),
    z: cm.map((v, i) => (i === 0 ? v : v - cm[i - 1])),
  }
  const docOf = (rank: number) =>
    doc({
      grenades: [{ t: 0, i: 0, s: 'thrown', slot: 1, rank, x: 0, y: 5, proj: 0 }],
      projectiles: [{ t0: 0, p: [[0, 0, 5], [14, 14, 5]], z: [3, 2.53], detoT: 14, detoX: 14, detoY: 5, fullRate }],
    } as unknown as Partial<ReplayDocument>)

  it('starts the timer before the detonation, at the grenade, and is cut there with a 20 ms fade', () => {
    const ev = grenadeSoundEvents(docOf(1), [])
    const blast = ev.find((e) => e.stem === 'explosion_plasma')!
    const fuse = ev.filter((e) => e.stem === FUSE_SOUND_STEMS[1])
    expect(fuse).toHaveLength(1)
    expect(blast.ms).toBeGreaterThan(FUSE_TIMER_MS[1]!)
    expect(fuse[0].ms).toBeCloseTo(blast.ms - 925, 6)
    expect(fuse[0].cutMs).toBeCloseTo(925, 6)
    expect(fuse[0].cutFadeMs).toBe(FUSE_CUT_FADE_MS)
    // Its place: the flight's sample at the whine's start (100 ms samples).
    const k = Math.floor(fuse[0].ms / 100 + 1e-9)
    expect(fuse[0].at).toEqual({ x: k, y: 5, z: z[k] })
    // A 1.7 s take stops at the detonation, fading only its last 20 ms.
    const env = soundEnvelopeOf(1.7, soundShapeOf(fuse[0]))
    expect(env.stopS).toBeCloseTo(0.925, 6)
    expect(env.fadeStartS).toBeCloseTo(0.905, 6)
  })

  it("plays the player event for the followed player's own Plasma, the world event for anyone else's", () => {
    const stems = (followed: string | null) =>
      grenadeSoundEvents(docOf(1), [], followed).filter((e) => e.stem.startsWith('fuse_'))
    const own = stems('A')
    expect(own.map((e) => e.stem)).toEqual([FUSE_PLAYER_SOUND_STEMS[1]])
    // Same time, place and cut as the world event: only the event differs.
    const world = stems('B')
    expect(world.map((e) => e.stem)).toEqual(['fuse_plasma'])
    expect(stems(null).map((e) => e.stem)).toEqual(['fuse_plasma'])
    expect({ ...own[0], stem: 'fuse_plasma' }).toEqual(world[0])
  })

  it('is the Plasma only: the Frag, Dynamo and Spike projs name no detonation started effect', () => {
    for (const rank of [0, 2, 3]) {
      expect(grenadeSoundEvents(docOf(rank), []).some((e) => e.stem.startsWith('fuse_'))).toBe(false)
    }
  })
})

describe('isKnownGrenadeRank', () => {
  it('is true for the four known ranks, false otherwise', () => {
    expect(isKnownGrenadeRank(0)).toBe(true)
    expect(isKnownGrenadeRank(3)).toBe(true)
    expect(isKnownGrenadeRank(4)).toBe(false)
    expect(isKnownGrenadeRank(-1)).toBe(false)
    expect(isKnownGrenadeRank(undefined)).toBe(false)
  })
})
