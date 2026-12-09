// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { buildSoundTimeline } from './replaySound'

/** A document with only the given shots and weapon labels: every other list empty, every other field absent. */
function docWithShots(shots: { t: number; slot: number; w: string }[]): ReplayDocumentReady {
  const doc: Record<string | symbol, unknown> = {
    frameIntervalMs: 1000 / 30,
    frameCount: 600,
    tracks: [],
    shots: shots.map((s) => ({ ...s, o: 0, x: 0, y: 0, h: 0, p: 0 })),
    weaponLabels: { br: { key: 'hinf_br75' }, pc: { key: 'hinf_pulse_carbine' }, ar: { key: 'hinf_ma40_ar' } },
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

  it('a weapon whose recording is one round keeps one sound per record', () => {
    const shots = [30, 32, 34].map((t) => ({ t, slot: 1, w: 'ar' }))
    expect(fireSounds(docWithShots(shots), 'hinf_ma40_ar')).toHaveLength(3)
  })
})
