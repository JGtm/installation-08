// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scoreTimelineOf, type ReplayScoreDocument } from '@/lib/replay/scoreTimeline'
import type { ReplayRoundClockReady } from '@/lib/replay/replayNormalize'
import { roundOpenings, roundResults, roundTransitions } from './roundsLogic'

// The ledger's Go port of the round break (cmd/infinite-theater-3d/serve_ledger_rounds.go, kind
// "round", type "end") is pinned to this rule by a shared fixture: both sides must list its
// `transitions` from the same document fragment, so a change to either rule fails a test.
describe('roundTransitions on the shared ledger fixture', () => {
  it('lists the fixture breaks the Go ledger lists', () => {
    const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../cmd/infinite-theater-3d/testdata/round_transitions.json'), 'utf8')) as {
      cases: { name: string; doc: ReplayScoreDocument & { roundClock?: ReplayRoundClockReady }; transitions: { endedIndex: number; frame: number }[] }[]
    }
    expect(fixture.cases.length).toBeGreaterThan(0)
    for (const c of fixture.cases) {
      const got = roundTransitions(scoreTimelineOf(c.doc), c.doc.roundClock)
      expect(got, c.name).toEqual(c.transitions.map(({ endedIndex, frame }) => ({ endedIndex, frame })))
    }
  })
})

describe('roundResults and roundOpenings', () => {
  const point = (t: number, remainingS: number, rate = 6) => ({ t, remainingS, limitS: 300, rate })
  const timeline = {
    players: [],
    holdTicks: [],
    teams: [
      { teamId: 0, total: [], rounds: [{ round: 0, points: [{ t: 40, v: 60 }] }, { round: 1, points: [{ t: 300, v: 5 }] }] },
      { teamId: 1, total: [], rounds: [{ round: 0, points: [{ t: 50, v: 100 }] }, { round: 1, points: [{ t: 310, v: 5 }] }] },
    ],
  }

  it('gives every round with its winner, and none on a tie', () => {
    expect(roundResults(timeline)).toEqual([{ round: 0, end: 50, winnerTeam: 1, tied: false }, { round: 1, end: 310, winnerTeam: null, tied: true }])
    const unnumbered = { ...timeline, teams: timeline.teams.map((t) => ({ ...t, teamId: undefined })) }
    expect(roundResults(unnumbered)[0]).toEqual({ round: 0, end: 50, winnerTeam: null, tied: false })
    expect(roundResults(undefined)).toEqual([])
  })

  it('ends a round at the clock\'s zero when nobody scored in its last seconds, the last round too', () => {
    const clock: ReplayRoundClockReady = { points: [point(10, 300), point(120, 0), point(125, 0, 1), point(205, 300, 1), point(236, 300), point(400, 0, 1)], overtime: [] }
    expect(roundResults(timeline, clock).map((r) => r.end)).toEqual([125, 400])
    expect(roundTransitions(timeline, clock)).toEqual([{ endedIndex: 1, frame: 125 }])
  })

  it('opens a round at each reset, and marks the one whose main clock stays parked', () => {
    const clock: ReplayRoundClockReady = { points: [point(10, 300), point(205, 300, 1), point(206, 299), point(400, 0, 1), point(480, 300, 1)], overtime: [] }
    expect(roundOpenings(clock)).toEqual([{ frame: 10, bonus: false }, { frame: 480, bonus: true }])
    expect(roundOpenings(undefined)).toEqual([])
  })
})
