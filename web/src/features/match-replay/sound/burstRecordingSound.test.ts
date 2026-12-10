// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { buildSoundTimeline } from './replaySound'

/** A document with only the given shots and weapon labels: every other list empty, every other field absent. */
function docWithShots(shots: { t: number; slot: number; w: string; o?: number; h?: number }[], frameIntervalMs = 1000 / 30): ReplayDocumentReady {
  const doc: Record<string | symbol, unknown> = {
    frameIntervalMs,
    frameCount: 600,
    tracks: [],
    shots: shots.map((s) => ({ o: 0, x: 0, y: 0, h: 0, p: 0, ...s })),
    weaponLabels: {
      br: { key: 'hinf_br75' },
      pc: { key: 'hinf_pulse_carbine' },
      ar: { key: 'hinf_ma40_ar' },
      sr: { key: 'hinf_shock_rifle' },
      nd: { key: 'hinf_needler' },
      av: { key: 'hinf_ma5k_avenger' },
    },
  }
  const EMPTY_LISTS = /s$|Episodes$|Changes$|Timeline$/
  return new Proxy(doc, {
    get: (t, k) => (k in t ? t[k] : typeof k === 'string' && EMPTY_LISTS.test(k) ? [] : undefined),
  }) as unknown as ReplayDocumentReady
}

const ONLY_WEAPONS = { weapon: true, grenade: false, melee: false, equipment: false, objective: false, announcer: false }

function fireSounds(doc: ReplayDocumentReady, stem: string) {
  return buildSoundTimeline(doc, [], ONLY_WEAPONS).filter((e) => e.stem === stem)
}

describe('whole-burst recordings: one take per trigger pull', () => {
  it('three BR shots 2 frames (~66 ms) apart from one shooter schedule one sound, at the first', () => {
    const events = fireSounds(docWithShots([{ t: 30, slot: 1, w: 'br' }, { t: 32, slot: 1, w: 'br' }, { t: 34, slot: 1, w: 'br' }]), 'hinf_br75')
    expect(events).toHaveLength(1)
    expect(events[0].ms).toBeCloseTo(1000, 0)
  })

  it('a second BR burst later schedules a second sound', () => {
    const shots = [30, 32, 34, 45, 47, 49].map((t) => ({ t, slot: 1, w: 'br' }))
    expect(fireSounds(docWithShots(shots), 'hinf_br75')).toHaveLength(2)
  })

  it('two different shooters firing at once do not merge', () => {
    const shots = [30, 32, 34].flatMap((t) => [{ t, slot: 1, w: 'br' }, { t: t + 1, slot: 2, w: 'br' }])
    expect(fireSounds(docWithShots(shots), 'hinf_br75')).toHaveLength(2)
  })

  it('a pull holds at most its rounds: back-to-back BR records start a new pull after three', () => {
    const shots = [30, 32, 34, 36].map((t) => ({ t, slot: 1, w: 'br' }))
    expect(fireSounds(docWithShots(shots), 'hinf_br75')).toHaveLength(2)
  })

  it('the Pulse Carbine sounds once per five-bolt pull', () => {
    const shots = [30, 32, 34, 36, 38].map((t) => ({ t, slot: 1, w: 'pc' }))
    expect(fireSounds(docWithShots(shots), 'hinf_pulse_carbine')).toHaveLength(1)
  })

  it('the Shock Rifle sounds once per three-round pull (match 205e48d5, 87.35 s: f2647 o2, f2647 o19, f2648 o3)', () => {
    const pull = (t0: number) => [{ t: t0, o: 2, slot: 516, w: 'sr' }, { t: t0, o: 19, slot: 516, w: 'sr' }, { t: t0 + 1, o: 3, slot: 516, w: 'sr' }]
    const events = fireSounds(docWithShots([...pull(30), ...pull(45)]), 'hinf_shock_rifle')
    // Each pull at its first record's millisecond (frame plus its 2 ms offset).
    expect(events.map((e) => Math.round(e.ms))).toEqual([1002, 1502])
  })

  it('a record published three times over sounds once (match 05dfe4e9, 707.025 s: Needler f21425 o3, x3)', () => {
    const same = { t: 30, o: 3, slot: 708, w: 'nd', h: 160.4 }
    const events = fireSounds(docWithShots([same, same, same, { t: 33, o: 0, slot: 708, w: 'nd', h: 150 }]), 'hinf_needler')
    expect(events.map((e) => Math.round(e.ms))).toEqual([1003, 1100])
  })

  it('two records of one frame with another aim are two shots and both sound', () => {
    const shots = [{ t: 30, o: 3, slot: 1, w: 'nd', h: 10 }, { t: 30, o: 3, slot: 1, w: 'nd', h: 12 }]
    expect(fireSounds(docWithShots(shots), 'hinf_needler')).toHaveLength(2)
  })

  it('a duplicated BR record does not count as one of its pull\'s rounds', () => {
    const shots = [{ t: 30, slot: 1, w: 'br' }, { t: 30, slot: 1, w: 'br' }, { t: 32, slot: 1, w: 'br' }, { t: 34, slot: 1, w: 'br' }]
    expect(fireSounds(docWithShots(shots), 'hinf_br75')).toHaveLength(1)
  })

  it('a shot sounds at its frame plus its offset: the MA5K run at 199.02 s (Outlook 05dfe4e9) plays 50 ms apart, not 33/66', () => {
    // TasteThePainbow's records f6031 o9, f6032 o26, f6034 o10, f6035 o27, f6037 o11 (33 ms frames).
    const shots = [[6031, 9], [6032, 26], [6034, 10], [6035, 27], [6037, 11]].map(([t, o]) => ({ t, o, slot: 1, w: 'av' }))
    const ms = fireSounds(docWithShots(shots, 33), 'hinf_ma5k_avenger').map((e) => e.ms)
    expect(ms).toEqual([199032, 199082, 199132, 199182, 199232])
    expect(ms.slice(1).map((m, i) => m - ms[i])).toEqual([50, 50, 50, 50])
  })

  it('a weapon whose recording is one round keeps one sound per record', () => {
    const shots = [30, 32, 34].map((t) => ({ t, slot: 1, w: 'ar' }))
    expect(fireSounds(docWithShots(shots), 'hinf_ma40_ar')).toHaveLength(3)
  })
})
