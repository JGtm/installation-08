// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shotSoundLive.test.ts — the sound timeline built with `shotSoundEventsLive` equals the whole
 * `buildSoundTimeline` at every live update, with and without a followed player.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { testReplayDoc } from '../test/testDoc'
import { buildSoundTimeline, SOUND_CATEGORIES_DEFAULT } from './replaySound'
import { shotSoundEventsLive, type ShotSoundLiveState } from './shotSoundLive'
import type { AnnouncerTrackInput } from './announcerSound'

type Shot = ReplayDocumentReady['shots'][number]
type Track = ReplayDocumentReady['tracks'][number]

const life = (slot: number, xuid: string, from: number, to: number) =>
  ({ slot, team: 0, xuid, startFrame: from, points: [{ t: from, x: 0, y: slot }, { t: to, x: 5, y: slot }] }) as unknown as Track

/** A BR pull (3 records 2 frames apart, two followers) and an AR shot per slot at `t`. */
function shotsAt(t: number): Shot[] {
  return [
    { t, slot: 1, w: 'br', x: 1, y: 1 },
    { t: t + 2, slot: 1, w: 'br', x: 1, y: 1 },
    { t: t + 4, slot: 1, w: 'br', x: 1, y: 1 },
    { t: t + 4, slot: 2, w: 'ar', x: 2, y: 2 },
  ] as unknown as Shot[]
}

function docs(): ReplayDocumentReady[] {
  const d0 = testReplayDoc({
    frameIntervalMs: 33,
    weaponLabels: { br: { key: 'hinf_br75' }, ar: { key: 'hinf_ma40_ar' } } as never,
    tracks: [life(1, 'A', 0, 60), life(2, 'B', 0, 60)],
    shots: [...shotsAt(10), ...shotsAt(40)],
  })
  // Update 1: both open lives grow, new shots appended (one at the same frame as the last one).
  const d1: ReplayDocumentReady = {
    ...d0,
    tracks: [life(1, 'A', 0, 120), d0.tracks[1]],
    shots: [...d0.shots, ...shotsAt(44), ...shotsAt(90)],
  }
  // Update 2: A dies and respawns as A2's slot 1 life, B's life grows; more shots.
  const d2: ReplayDocumentReady = {
    ...d1,
    tracks: [{ ...life(1, 'A', 0, 120), endFrame: 120 } as Track, life(2, 'B', 0, 200), life(1, 'A', 130, 200)],
    shots: [...d1.shots, ...shotsAt(150)],
  }
  // Update 3: a shot appended BEFORE the last walked frame (whole), and nothing else.
  const d3: ReplayDocumentReady = { ...d2, shots: [...d2.shots, ...(shotsAt(100).slice(3) as Shot[])] }
  return [d0, d1, d2, d3]
}

const announcerOf = (followed: string | null) => (followed === null ? undefined : ({ followed } as unknown as AnnouncerTrackInput))

describe('shotSoundEventsLive', () => {
  for (const followed of [null, 'A', 'B']) {
    it(`each update's timeline equals the whole build (followed ${followed})`, () => {
      let state: ShotSoundLiveState | null = null
      for (const doc of docs()) {
        state = shotSoundEventsLive(state, doc, followed)
        const live = buildSoundTimeline(doc, [], SOUND_CATEGORIES_DEFAULT, undefined, null, announcerOf(followed), state)
        const whole = buildSoundTimeline(doc, [], SOUND_CATEGORIES_DEFAULT, undefined, null, announcerOf(followed))
        expect(live).toEqual(whole)
        expect(whole.length).toBeGreaterThan(0)
      }
    })
  }

  it('appends without re-reading the earlier shots when no followed player', () => {
    const [d0, d1] = docs()
    const s0 = shotSoundEventsLive(null, d0, null)
    const s1 = shotSoundEventsLive(s0, d1, null)
    for (let i = 0; i < d0.shots.length; i++) expect(s1.perShot[i]).toBe(s0.perShot[i])
  })
})
