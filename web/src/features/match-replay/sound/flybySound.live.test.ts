// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * flybySound.live.test.ts — `flybySoundEventsLive` carried across the updates of a live match equals
 * the whole `flybySoundEvents` at every update; `mergeExtras` equals the one stable sort it replaces.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { flybySoundEvents, flybySoundEventsLive, type FlybyLiveState } from './flybySound'
import type { FootstepManifest } from './footstepManifest'
import type { ReplaySoundEvent } from './replaySoundVariants'
import { FALLOFF_UNITS_PER_WORLD_UNIT } from './soundSpatial'
import { mergeExtras } from './useSoundTimeline'

const EMPTY_LISTS = /s$|Episodes$|Changes$|Timeline$/

/** A document's proxy: an absent array key reads as an empty list. */
function asDoc(d: Record<string | symbol, unknown>): ReplayDocumentReady {
  return new Proxy(d, {
    get: (t, k) => (k in t ? t[k] : typeof k === 'string' && EMPTY_LISTS.test(k) ? [] : undefined),
  }) as unknown as ReplayDocumentReady
}

const life = (slot: number, xuid: string, x: number, y: number, to: number) => ({ slot, xuid, startFrame: 0, points: [{ t: 0, x, y, z: 0 }, { t: to, x, y, z: 0 }] })
const shot = (t: number, slot = 1) => ({ t, o: 5, slot, x: 0, y: 0, h: 0, p: 0, w: 'w1' })

const take = (file: string, gainDb: number) => ({ file, media: 1, durationMs: 200, gainDb, falloff: 'f' })
const MANIFEST: FootstepManifest = {
  version: 8,
  feet: {},
  movement: {},
  flybys: { hinf_bandit: { takes: [take('foot_00000001.ogg', -30), take('foot_00000002.ogg', -30)] } },
  falloffs: { f: { volume: [[0, 0, 4], [5 * FALLOFF_UNITS_PER_WORLD_UNIT, 0, 4], [8 * FALLOFF_UNITS_PER_WORLD_UNIT, -1, 4]] } },
}

function docs(): ReplayDocumentReady[] {
  const base = { matchId: 'm', frameIntervalMs: 1000 / 30, weaponLabels: { w1: { key: 'hinf_bandit' } } }
  const r0 = { ...base, tracks: [life(1, 'A', 0, 0, 100), life(2, 'B', 10, 1, 100)], shots: [shot(30), shot(31)], damages: [] as unknown[] }
  // B's life grows (replaced track), shots appended, one in the grown part.
  const r1 = { ...r0, tracks: [r0.tracks[0], life(2, 'B', 10, 1, 200), life(1, 'A', 0, 0, 200)], shots: [...r0.shots, shot(40), shot(150)] }
  // C stands between A and B from frame 35 and A's round stops in C at 40: an earlier shot goes silent.
  const r2 = { ...r1, tracks: [...r1.tracks, { ...life(3, 'C', 5, 0.5, 60), startFrame: 35, points: [{ t: 35, x: 5, y: 0.5, z: 0 }, { t: 60, x: 5, y: 0.5, z: 0 }] }], damages: [{ t: 40, by: 1, slot: 3 }], shots: [...r1.shots, shot(160)] }
  // Nothing new but one appended shot from B (the followed player's own: silent).
  const r3 = { ...r2, shots: [...r2.shots, shot(170, 2)] }
  // A replaced shot: whole.
  const r4 = { ...r3, shots: [shot(32), ...r3.shots.slice(1)] }
  return [r0, r1, r2, r3, r4].map((r) => asDoc(r as unknown as Record<string, unknown>))
}

describe('flybySoundEventsLive', () => {
  for (const followed of ['B', 'A', null]) {
    it(`each update equals the whole build (followed ${followed})`, () => {
      let state: FlybyLiveState | null = null
      for (const doc of docs()) {
        state = flybySoundEventsLive(state, doc, MANIFEST, followed)
        expect(state.sorted).toEqual(flybySoundEvents(doc, MANIFEST, followed))
      }
    })
  }

  it('the fixture makes flybys and the stop removes one', () => {
    const [, d1, d2] = docs()
    const at40 = (d: ReplayDocumentReady) => flybySoundEvents(d, MANIFEST, 'B').filter((e) => Math.abs(e.ms - (40 * 1000) / 30 - 5) < 1).length
    expect(at40(d1)).toBeGreaterThan(0)
    expect(at40(d2)).toBe(0)
  })
})

describe('mergeExtras', () => {
  const ev = (ms: number, stem: string) => ({ ms, stem }) as ReplaySoundEvent
  it('equals the stable sort of the track followed by every list', () => {
    const track = [ev(0, 't0'), ev(5, 't1'), ev(5, 't2'), ev(9, 't3')]
    const extras = [[ev(5, 'a0'), ev(1, 'a1'), ev(5, 'a2')], [], [ev(0, 'b0'), ev(5, 'b1'), ev(12, 'b2')], [ev(9, 'c0')]]
    const whole = [...track, ...extras.flat()].sort((a, b) => a.ms - b.ms)
    expect(mergeExtras(track, extras).map((e) => e.stem)).toEqual(whole.map((e) => e.stem))
    expect(mergeExtras(track, [[], []])).toBe(track)
  })
})
