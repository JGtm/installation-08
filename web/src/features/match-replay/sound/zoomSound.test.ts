// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * zoomSound.test.ts — the followed player's scope-in and scope-out sounds: the entered level's
 * zoom-in on a rise (0 to 1, 1 to 2), the left level's zoom-out on a return to the hip, nothing for
 * a level the life starts with, 10x back to 5x, another player, or an unfollowed view.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'

import { testReplayDoc } from '../test/testDoc'
import { scopeLevelChanges } from '../model/scopeLogic'
import { busPathDb } from './masterBus'
import { zoomLibrary, zoomSoundEvents, type ZoomLibrary } from './zoomSound'

const FPS = 30
const S7 = '0x0A1992BC'

/** The S7's sight as the installed game gives it: its own zoom-in per level, one zoom-out. */
const LIBRARY: ZoomLibrary = new Map([
  ['0a1992bc', {
    in: [{ stems: ['reload_in5a', 'reload_in5b'], gainDb: -3, delayMs: 0 }, { stems: ['reload_in10'], gainDb: -4, delayMs: 20 }],
    out: [{ stems: ['reload_out'], gainDb: -5, delayMs: 0 }, { stems: ['reload_out'], gainDb: -5, delayMs: 0 }],
  }],
])

/** A life of 301 frames aiming every frame, its scope level `level(t)` (0 = no `s`). */
const track = (slot: number, xuid: string, level: (t: number) => number) => ({
  slot, team: 0, xuid, startFrame: 0, endFrame: 300,
  points: Array.from({ length: 301 }, (_, t) => ({ t, x: 0, y: 0, z: 0, h: 0, ...(level(t) > 0 ? { s: level(t) } : {}) })),
})

/** 5x from frame 60, 10x from 120, back to the hip at 180. */
const SCOPED = (t: number) => (t >= 60 && t < 120 ? 1 : t >= 120 && t < 180 ? 2 : 0)

function doc(level: (t: number) => number, over: Omit<Partial<ReplayDocument>, 'roster'> = {}) {
  return testReplayDoc({
    frameIntervalMs: 1000 / FPS,
    frameCount: 301,
    tracks: [track(1, 'A', level), track(2, 'B', SCOPED)],
    roster: [{ xuid: 'A', filmIndex: 0, team: 0 }, { xuid: 'B', filmIndex: 1, team: 1 }],
    loadouts: [{ t: 0, slot: 1, w: [S7] }, { t: 0, slot: 2, w: [S7] }],
    inventory: [{ t: 0, slot: 1, d: 0 }, { t: 0, slot: 2, d: 0 }],
    weaponLabels: { [S7]: { en: 'S7', fr: 'S7', tint: 'kinetic', key: 'hinf_s7_sniper' } },
    ...over,
  })
}

const at = (frame: number) => (frame * 1000) / FPS

describe('scopeLevelChanges', () => {
  it('reads each rise and fall of the level at its frame, never the life start', () => {
    const d = doc((t) => (t < 30 ? 1 : SCOPED(t)))
    const a = d.tracks.find((t) => t.slot === 1)!
    expect(scopeLevelChanges(d, a.points, 0, 300)).toEqual([
      { t: 30, from: 1, to: 0 },
      { t: 60, from: 0, to: 1 },
      { t: 120, from: 1, to: 2 },
      { t: 180, from: 2, to: 0 },
    ])
  })
})

describe('zoomSoundEvents', () => {
  it("plays the entered level's zoom-in on each rise and the zoom-out on the return, without a place", () => {
    const events = zoomSoundEvents(doc(SCOPED), LIBRARY, 'A')
    expect(events.map((e) => [Math.round(e.ms), e.stem, e.gainDb])).toEqual([
      [Math.round(at(60)), 'reload_in5a', -3],
      [Math.round(at(120) + 20), 'reload_in10', -4],
      [Math.round(at(180)), 'reload_out', -5],
    ])
    expect(events[0].variants).toEqual(['reload_in5a', 'reload_in5b'])
    expect(events.every((e) => e.at === undefined)).toBe(true)
  })

  it('a level the film opens on plays nothing; its end plays the zoom-out', () => {
    const events = zoomSoundEvents(doc((t) => (t < 30 ? 1 : 0)), LIBRARY, 'A')
    expect(events.map((e) => [Math.round(e.ms), e.stem])).toEqual([[Math.round(at(30)), 'reload_out']])
  })

  it('10x back to 5x plays nothing; a straight 0 to 10x plays the 10x zoom-in', () => {
    const events = zoomSoundEvents(doc((t) => (t >= 60 && t < 90 ? 2 : t >= 90 && t < 120 ? 1 : 0)), LIBRARY, 'A')
    expect(events.map((e) => e.stem)).toEqual(['reload_in10', 'reload_out'])
  })

  it("plays nothing for another player's zoom, an unfollowed view or a weapon without zoom sounds", () => {
    expect(zoomSoundEvents(doc(() => 0), LIBRARY, 'A')).toEqual([])
    expect(zoomSoundEvents(doc(SCOPED), LIBRARY, null)).toEqual([])
    expect(zoomSoundEvents(doc(SCOPED), new Map(), 'A')).toEqual([])
  })
})

describe('zoomLibrary', () => {
  it("reads the manifest's zoom levels with each first take's level, bus and delay", () => {
    const lib = zoomLibrary({
      zoom: {
        '0a1992bc': {
          levels: [
            { inSound: 'f8a04fd6', in: [{ file: 'reload_00000001.ogg', delayMs: 0, gainDb: -2, bus: 'aa' }], outSound: 'df67450c', out: [{ file: 'reload_00000003.ogg', delayMs: 10, gainDb: -6 }] },
            { inSound: 'df054b96', in: null, outSound: 'df67450c', out: [{ file: 'reload_00000003.ogg', delayMs: 10, gainDb: -6 }] },
          ],
        },
      },
    }, ['0a1992bc', '2b1824d5'])
    const s7 = lib.get('0a1992bc')!
    expect(lib.has('2b1824d5')).toBe(false)
    expect(s7.in[0]).toEqual({ stems: ['reload_00000001'], gainDb: -2 + busPathDb(undefined), delayMs: 0, bus: 'aa' })
    expect(s7.in[1]).toBeUndefined()
    expect(s7.out[1]).toMatchObject({ stems: ['reload_00000003'], delayMs: 10 })
  })

  it('a manifest before v10 has no zoom sounds', () => {
    expect(zoomLibrary({}, ['0a1992bc']).size).toBe(0)
  })
})
