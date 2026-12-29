// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// A small, made-up published document through the boundary, the normalization and the readers of the round clock,
// the score banner and the damages.
import { describe, expect, it } from 'vitest'

import { damageArcsAt } from '@/features/match-replay/model/damageArcs'
import { roundClockMsAt } from '@/features/match-replay/model/hud3d_logic'
import { mainClockRoundAt } from '@/features/match-replay/model/roundsLogic'
import { readScoreBanner, type ScoreBannerFilm } from '@/features/match-replay/model/scoreBannerLogic'
import { recordedMotion } from '@/features/match-replay/scene3d/recordedMotion3d'

import { fromPublishedDocument, type PublishedReplayDocument } from './publishedDocument'
import { normalizeReplayDocument } from './replayNormalize'
import { scoreTimelineOf } from './scoreTimeline'

const life = (slot: number, xuid: string, x: number) => ({
  slot, xuid, team: slot % 2, startFrame: 0, endFrame: 1000,
  points: [{ t: 0, x, y: 0, h: 0 }],
  fullRate: { t: [0, 16], x: [x * 100, 5], y: [0, 0], z: [0, 0] },
})

const published = {
  frameIntervalMs: 100,
  matchId: 'm',
  roster: [{ filmIndex: 1, xuid: '1', name: 'A' }, { filmIndex: 2, xuid: '2', name: 'B' }],
  tracks: [life(600, '1', 0), life(601, '2', 5)],
  damage: [{ t: 50, slot: 600, by: 601, effect: '0000000a', zone: 'leftArm', shield: 10, body: 0 }],
  roundClock: [
    { t: -20, left: 720.1, limit: 720.1, state: 1 },
    { t: 0, left: 720.1, limit: 720.1, state: 6 },
    { t: 100, left: 710.2, limit: 720.1, state: 6 },
    { t: 101, left: 709.7, limit: 720.1, state: 6 },
    { t: 200, left: 0, limit: 720.1, state: 1 },
    { t: 300, left: 720.1, limit: 720.1, state: 1 },
  ],
  overtimeClock: [{ t: 300, left: 300.2, limit: 300.2, state: 1 }, { t: 320, left: 299.1, limit: 300.2, state: 6 }],
  scoreTimeline: {
    teams: [
      { teamId: 0, total: [{ t: 40, v: 1 }], rounds: [{ round: 0, points: [{ t: 40, v: 1 }] }] },
      { teamId: 1, total: [], rounds: [] },
    ],
  },
} as unknown as PublishedReplayDocument

const film = { camps: [{ team: 0 }, { team: 1 }], ofTeam: (t: number) => t === 0 } as unknown as ScoreBannerFilm

const prepare = (d: PublishedReplayDocument) => normalizeReplayDocument(fromPublishedDocument(d))

describe('a published document through the readers', () => {
  const doc = prepare(published)

  it('reads the clock in whole seconds, the overtime one while the main clock is stopped', () => {
    expect(roundClockMsAt(doc.roundClock, 0)).toBe(720_000)
    expect(roundClockMsAt(doc.roundClock, 150)).toBe(710_000)
    expect(roundClockMsAt(doc.roundClock, 250)).toBe(0)
    expect(roundClockMsAt(doc.roundClock, 310)).toBe(300_000)
    expect(roundClockMsAt(doc.roundClock, 330)).toBe(299_000)
    expect(doc.roundClock?.points.map((p) => p.t)).toEqual([0, 100, 200, 300])
    expect(mainClockRoundAt(doc.roundClock, 310)).toBe(1)
  })

  it('gives the score banner that clock', () => {
    const banner = readScoreBanner(scoreTimelineOf(doc), film, 150, doc.roundClock)
    expect(banner?.ally.score).toBe(1)
    expect(banner?.enemy.score).toBe(0)
  })

  it('gives the damage readers their hits, with the region', () => {
    expect(doc.damages).toEqual([{ t: 50, slot: 600, by: 601, src: 10, region: 'left_arm' }])
    expect(damageArcsAt(doc, 600, 55)).toHaveLength(1)
  })

  it('leaves an already converted document as it is', () => {
    const once = fromPublishedDocument(published)
    expect(fromPublishedDocument(once as PublishedReplayDocument)).toEqual(once)
  })

  it('has no clock without a main reading, and no error on null, absent or empty channels', () => {
    for (const roundClock of [undefined, null, []]) {
      expect(prepare({ ...published, roundClock } as PublishedReplayDocument).roundClock).toBeUndefined()
    }
    for (const empty of [undefined, null, []]) {
      const d = prepare({
        ...published, overtimeClock: empty, grenadeSwaps: empty, controlSpans: empty, shots: empty, stances: empty,
      } as PublishedReplayDocument)
      expect(d.roundClock?.overtime).toEqual([])
      expect(d.grenadeSwaps).toEqual([])
      expect(d.shots).toEqual([])
      expect(d.stances).toEqual([])
    }
  })

  it('keeps the position records where the film publishes no velocity column', () => {
    const fr = doc.tracks[0].fullRate!
    expect(fr.vel).toBeUndefined()
    expect(recordedMotion(fr)).toBe(fr)
  })
})
