// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hitSound.test.ts — the followed player's hit ticks and kill confirms: each at its hit plus the
 * game's start delay, the fatal hit sounding the kill only, the headshot kill its own case, nothing
 * for a teammate, a self-hit, another shooter or an unfollowed view.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'

import { testReplayDoc } from '../test/testDoc'
import type { ReplayKill } from '../model/killFeedLogic'
import { hitSoundEvents } from './hitSound'
import { hitLibrary, parseReloadManifest, type HitLibrary } from './reloadManifest'
import { killSound, meleeKillIsHeard, MELEE_KILL_SOUND_STEM } from './replaySound'

const FPS = 30
const MA40 = '0x48C19D2D'
const ms = (frame: number) => (frame * 1000) / FPS

/** The MA40's cases as the installed game gives them: five tick takes at 90 ms, the kill media at 100 ms. */
const LIBRARY: HitLibrary = new Map([
  ['48c19d2d', {
    hit: { delayMs: 90, stems: ['reload_25cec4bc', 'reload_345bd76e'] },
    kill: { delayMs: 100, stems: ['reload_3a70f021'] },
    headshotKill: { delayMs: 110, stems: ['reload_3a70f022'] },
  }],
])

const track = (slot: number, team: number, xuid: string) => ({
  slot, team, xuid, startFrame: 0, endFrame: 300,
  points: Array.from({ length: 301 }, (_, t) => ({ t, x: 0, y: 0, z: 0, h: 0 })),
})

/** A on slot 1 (team 0, MA40 in hand), B on slot 2 (team 1), C on slot 3 (team 0). */
function doc(over: Omit<Partial<ReplayDocument>, 'roster'> = {}) {
  return testReplayDoc({
    frameIntervalMs: 1000 / FPS,
    frameCount: 301,
    tracks: [track(1, 0, 'A'), track(2, 1, 'B'), track(3, 0, 'C')],
    // The team is the roster's (`buildPlayers`), not the track's.
    roster: [{ xuid: 'A', filmIndex: 0, team: 0 }, { xuid: 'B', filmIndex: 1, team: 1 }, { xuid: 'C', filmIndex: 2, team: 0 }],
    loadouts: [{ t: 0, slot: 1, w: [MA40] }, { t: 0, slot: 2, w: [MA40] }],
    inventory: [{ t: 0, slot: 1, d: 0 }, { t: 0, slot: 2, d: 0 }],
    weaponLabels: { [MA40]: { en: 'MA40', fr: 'MA40', tint: 'kinetic', key: 'hinf_ma40_ar' } },
    ...over,
  })
}

const kill = (frame: number, headshot = false) => ({ replayMs: ms(frame), xuid: 'A', headshot }) as unknown as ReplayKill

describe('hitSoundEvents', () => {
  it("each of the followed player's hits plays the tick its delay after the hit, with its takes", () => {
    const events = hitSoundEvents(doc({ damages: [{ t: 30, slot: 2, by: 1 }, { t: 60, slot: 2, by: 1 }] }), [], LIBRARY, 'A')
    expect(events.map((e) => Math.round(e.ms))).toEqual([1090, 2090])
    expect(events[0]).toMatchObject({ stem: 'reload_25cec4bc', variants: ['reload_25cec4bc', 'reload_345bd76e'] })
    expect(events[0].at).toBeUndefined()
  })

  it('the fatal hit sounds the kill confirm and no tick; a headshot kill plays its own case', () => {
    const d = doc({ damages: [{ t: 30, slot: 2, by: 1 }, { t: 90, slot: 2, by: 1 }, { t: 150, slot: 2, by: 1 }] })
    const events = hitSoundEvents(d, [kill(90), kill(150, true)], LIBRARY, 'A')
    expect(events.map((e) => [Math.round(e.ms), e.stem])).toEqual([
      [1090, 'reload_25cec4bc'],
      [3100, 'reload_3a70f021'],
      [5110, 'reload_3a70f022'],
    ])
  })

  it('a case whose chain uses the game aux sends carries its reverbDb (reloads.json 9); one without is dry', () => {
    const m = parseReloadManifest({
      version: 9,
      weapons: {},
      vents: {},
      hits: {
        '48c19d2d': {
          hit: [{ file: 'reload_25cec4bc.ogg', durationMs: 100, delayMs: 90, reverbDb: 22 }],
          kill: [{ file: 'reload_3a70f021.ogg', durationMs: 300, delayMs: 100 }],
          headshotKill: null,
        },
      },
    })
    const lib = hitLibrary(m!, ['48c19d2d'])
    const d = doc({ damages: [{ t: 30, slot: 2, by: 1 }, { t: 90, slot: 2, by: 1 }] })
    const events = hitSoundEvents(d, [kill(90)], lib, 'A')
    expect(events.map((e) => [e.stem, e.reverbDb])).toEqual([['reload_25cec4bc', 22], ['reload_3a70f021', undefined]])
    expect('reverbDb' in events[1]).toBe(false)
  })

  it('nothing for a teammate, a self-hit, another shooter, or no followed player', () => {
    const d = doc({ damages: [{ t: 30, slot: 3, by: 1 }, { t: 40, slot: 1, by: 1 }, { t: 50, slot: 1, by: 2 }] })
    expect(hitSoundEvents(d, [], LIBRARY, 'A')).toEqual([])
    expect(hitSoundEvents(doc({ damages: [{ t: 30, slot: 2, by: 1 }] }), [kill(200)], LIBRARY, null)).toEqual([])
  })

  it('a hit on a teammate plays the friendly hit; a hit that empties a shield plays the shield break', () => {
    const lib: HitLibrary = new Map([['48c19d2d', {
      ...LIBRARY.get('48c19d2d')!,
      friendlyHit: { delayMs: 50, stems: ['reload_2dde1ea3'] },
      shieldBreak: { delayMs: 160, stems: ['reload_1773138b'] },
    }]])
    // B's shield: full, 0.4 after the hit at frame 30, empty after the hit at frame 60.
    const shielded = { ...track(2, 1, 'B'), points: track(2, 1, 'B').points.map((p) => ({ ...p, sh: p.t < 30 ? 1 : p.t < 60 ? 0.4 : 0 })) }
    const d = doc({
      tracks: [track(1, 0, 'A'), shielded, track(3, 0, 'C')],
      damages: [{ t: 30, slot: 2, by: 1 }, { t: 60, slot: 2, by: 1 }, { t: 70, slot: 3, by: 1 }],
    })
    expect(hitSoundEvents(d, [], lib, 'A').map((e) => [Math.round(e.ms), e.stem])).toEqual([
      [1090, 'reload_25cec4bc'],
      [2090, 'reload_25cec4bc'],
      [2160, 'reload_1773138b'],
      [2383, 'reload_2dde1ea3'],
    ])
  })

  it("his melee kill's one confirm is replaySound's melee_kill; a bullet kill keeps the held weapon's", () => {
    const melee = { ...kill(90), weaponImageUrl: '/assets/killfeed/killfeed-65.png?v=2' } as ReplayKill
    const d = doc({ damages: [{ t: 30, slot: 2, by: 1 }, { t: 90, slot: 2, by: 1 }, { t: 150, slot: 2, by: 1 }] })
    expect(hitSoundEvents(d, [melee, kill(150)], LIBRARY, 'A').map((e) => [Math.round(e.ms), e.stem])).toEqual([
      [1090, 'reload_25cec4bc'],
      [5100, 'reload_3a70f021'],
    ])
    // The other path posts exactly one confirm for it: the followed player's own melee kill.
    expect(killSound(melee)?.stem).toBe(MELEE_KILL_SOUND_STEM)
    expect(meleeKillIsHeard(melee, 'A')).toBe(true)
    expect(killSound(kill(150))?.stem).not.toBe(MELEE_KILL_SOUND_STEM)
  })

  it('a weapon the library has no sounds for stays silent', () => {
    expect(hitSoundEvents(doc({ damages: [{ t: 30, slot: 2, by: 1 }] }), [kill(90)], new Map(), 'A')).toEqual([])
  })
})

describe('the manifest hits', () => {
  it('reads each case with its delay; a case written null is empty', () => {
    const m = parseReloadManifest({
      version: 4, weapons: {},
      hits: { '48c19d2d': {
        hit: [{ file: 'reload_25cec4bc.ogg', media: 1, durationMs: 309, delayMs: 90 }],
        kill: [{ file: 'reload_3a70f021.ogg', media: 2, durationMs: 2192, delayMs: 100 }],
        headshotKill: null,
      } },
    })
    expect(m).not.toBeNull()
    const lib = hitLibrary(m!, ['48c19d2d', '2b1824d5'])
    expect(lib.get('48c19d2d')).toEqual({
      hit: { delayMs: 90, stems: ['reload_25cec4bc'] },
      kill: { delayMs: 100, stems: ['reload_3a70f021'] },
    })
    expect(lib.has('2b1824d5')).toBe(false)
  })

  it('reads the v5 friendly hit and shield break', () => {
    const take = (file: string, delayMs: number) => [{ file, media: 1, durationMs: 100, delayMs }]
    const m = parseReloadManifest({
      version: 5, weapons: {},
      hits: { '48c19d2d': { hit: [], kill: [], headshotKill: [], friendlyHit: take('reload_2dde1ea3.ogg', 50), shieldBreak: take('reload_1773138b.ogg', 160) } },
    })
    expect(hitLibrary(m!, ['48c19d2d']).get('48c19d2d')).toEqual({
      friendlyHit: { delayMs: 50, stems: ['reload_2dde1ea3'] },
      shieldBreak: { delayMs: 160, stems: ['reload_1773138b'] },
    })
  })

  it('refuses a hits entry of the wrong shape', () => {
    expect(parseReloadManifest({ version: 4, weapons: {}, hits: { x: { hit: [{ file: 1 }], kill: [], headshotKill: [] } } })).toBeNull()
  })
})
