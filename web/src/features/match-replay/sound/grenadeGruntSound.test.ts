// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'
import { testReplayDoc } from '../test/testDoc'
import type { FootstepManifest } from './footstepManifest'
import { GRUNT_LEAD_MS, gruntVoicesOf, hash32, pickTake, throwFoleyEvents, throwGruntEvents, voiceIndexOf } from './grenadeGruntSound'

const VOICES = [['g1', 'g1_v2', 'g1_v3']]

function doc(grenadeFrame: number, startFrame = 0, over: Partial<ReplayDocument> = {}) {
  return testReplayDoc({
    frameIntervalMs: 100,
    frameCount: 200,
    tracks: [{ slot: 1, team: 0, xuid: 'A', startFrame, endFrame: 190, points: [{ t: startFrame, x: 3, y: 4, h: 0 }] }],
    grenades: [{ t: grenadeFrame, i: 7, s: 'thrown', slot: 1, rank: 0, x: 3, y: 4 }],
    ...over,
  })
}

describe('throwGruntEvents timing', () => {
  it('starts the grunt 533 ms before the grenade appears', () => {
    expect(GRUNT_LEAD_MS).toBe(533)
    const [ev] = throwGruntEvents(doc(50), VOICES)
    expect(ev.ms).toBe(5000 - 533)
  })

  it('never before the film start', () => {
    const [ev] = throwGruntEvents(doc(2), VOICES)
    expect(ev.ms).toBe(0)
  })

  it("never before the thrower's spawn", () => {
    const [ev] = throwGruntEvents(doc(52, 50), VOICES)
    expect(ev.ms).toBe(5000)
  })

  it("anchors on the slot's throwStart action when the film has one", () => {
    const d = doc(50, 0, {
      actions: [
        { t: 30, ms: 3000, slot: 1, kind: 'throwStart' },
        { t: 44, ms: 4400, slot: 1, kind: 'throwStart' },
        { t: 45, ms: 4500, slot: 2, kind: 'throwStart' },
      ],
    } as Partial<ReplayDocument>)
    expect(throwGruntEvents(d, VOICES)[0].ms).toBe(4400)
  })

  it("does not reuse an action that came before the slot's previous grenade", () => {
    const d = doc(50, 0, {
      grenades: [
        { t: 20, i: 1, s: 'thrown', slot: 1, rank: 0, x: 3, y: 4 },
        { t: 50, i: 2, s: 'thrown', slot: 1, rank: 0, x: 3, y: 4 },
      ],
      actions: [{ t: 15, ms: 1500, slot: 1, kind: 'throwStart' }],
    } as Partial<ReplayDocument>)
    expect(throwGruntEvents(d, VOICES).map((e) => e.ms)).toEqual([1500, 5000 - 533])
  })

  it('places the armor foley at frames 0, 0, 3 and 18 after the throw start', () => {
    const take = (n: number) => ({ file: `foot_${n}.ogg`, durationMs: 300 })
    const manifest = {
      version: 12,
      feet: {},
      movement: {
        throw_foley_f0a: { takes: [take(1), take(2)] },
        throw_foley_f0b: { takes: [take(3)] },
        throw_foley_f3: { takes: [take(4), take(5)] },
        throw_foley_f18: { takes: [take(6), take(7)] },
      },
    } as unknown as FootstepManifest
    const evs = throwFoleyEvents(doc(50), manifest)
    expect(evs.map((e) => e.ms)).toEqual([4467, 4467, 4567, 5067])
    expect(evs.every((e) => e.footstep)).toBe(true)
  })

  it("plays the game's level, and the first-person event for the followed player's own throw", () => {
    const manifest = {
      version: 21,
      feet: {},
      movement: { throw_foley_f0b: { takes: [{ file: 'foot_00000003.ogg', durationMs: 300, gainDb: 16, busDb: -5, falloff: 'f' }] } },
      movementFirstPerson: { throw_foley_f0b: { takes: [{ file: 'foot_00000009.ogg', durationMs: 300, gainDb: -8, busDb: -5 }] } },
      falloffs: { f: { volume: [[0, 0], [30, -1]] } },
    } as unknown as FootstepManifest
    const [theirs] = throwFoleyEvents(doc(50), manifest, 'B')
    expect(theirs.stem).toBe('foot_00000003')
    expect(theirs.gainDb).toBe(16)
    expect(theirs.at).toEqual({ x: 3, y: 4 })
    expect(theirs.falloff).toBeDefined()
    const [own] = throwFoleyEvents(doc(50), manifest, 'A')
    expect(own.stem).toBe('foot_00000009')
    expect(own.gainDb).toBe(-8)
    expect(own.at).toBeUndefined()
    expect(own.falloff).toBeUndefined()
  })

  it('seeds the pick from the grenade id and frame, not the shifted time', () => {
    const a = throwGruntEvents(doc(50), VOICES)[0]
    const b = throwGruntEvents(doc(50, 49), VOICES)[0]
    expect(b.ms).not.toBe(a.ms)
    expect(b.stem).toBe(a.stem)
    expect(a.stem).toBe(VOICES[0][pickTake(3, hash32('A:7:50'), undefined)])
  })
})

describe('gruntVoicesOf', () => {
  it('groups the manifest stems by voice, in take order, skipping a missing index', () => {
    const raw = {
      version: 3,
      sounds: {
        grenadethrow_spartan02_v3: {},
        grenadethrow_spartan01: {},
        grenadethrow_spartan01_v10: {},
        grenadethrow_spartan01_v2: {},
        grenadethrow_spartan02: {},
        grapple_fire: {},
      },
    }
    expect(gruntVoicesOf(raw)).toEqual([
      ['grenadethrow_spartan01', 'grenadethrow_spartan01_v2', 'grenadethrow_spartan01_v10'],
      ['grenadethrow_spartan02', 'grenadethrow_spartan02_v3'],
    ])
  })

  it('is null without any grunt', () => {
    expect(gruntVoicesOf({ sounds: { grapple_fire: {} } })).toBeNull()
    expect(gruntVoicesOf(null)).toBeNull()
  })
})

describe('pickTake', () => {
  it('is deterministic for a given seed', () => {
    for (let s = 0; s < 50; s++) {
      const seed = hash32(`p:${s}:${s * 3}`)
      expect(pickTake(7, seed, 2)).toBe(pickTake(7, seed, 2))
    }
  })

  it('never repeats the previous take when there is more than one', () => {
    for (const count of [2, 5, 6, 7]) {
      let prev: number | undefined
      for (let s = 0; s < 500; s++) {
        const i = pickTake(count, hash32(`x:${s}`), prev)
        expect(i).toBeGreaterThanOrEqual(0)
        expect(i).toBeLessThan(count)
        expect(i).not.toBe(prev)
        prev = i
      }
    }
  })

  it('takes the only take of a one-take voice', () => {
    expect(pickTake(1, 12345, 0)).toBe(0)
  })
})

describe('voiceIndexOf', () => {
  it('keeps one voice per player and spreads players over the voices', () => {
    const seen = new Set<number>()
    for (let p = 0; p < 64; p++) {
      const xuid = `xuid(${2533274800000000 + p})`
      const v = voiceIndexOf(xuid, 8)
      expect(voiceIndexOf(xuid, 8)).toBe(v)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(8)
      seen.add(v)
    }
    expect(seen.size).toBeGreaterThan(4)
  })
})
