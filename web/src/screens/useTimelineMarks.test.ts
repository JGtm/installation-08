// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LedgerEvent } from '../features/match-replay/export/renderCoverage'
import { testReplayDoc } from '../features/match-replay/test/testDoc'
import { useTimelineMarks } from './useTimelineMarks'

vi.mock('../features/match-replay/export/renderCoverage', () => ({
  fetchLedger: vi.fn(),
}))
import { fetchLedger } from '../features/match-replay/export/renderCoverage'

const A = { xuid: 'a', gamertag: 'Alpha' }
const B = { xuid: 'b', gamertag: 'Bravo' }
const ev = (id: string, kind: string, ms: number, more: Partial<LedgerEvent> = {}): LedgerEvent => ({ id, kind, frame: Math.round(ms / 33), ms, ...more })
const LEDGER: LedgerEvent[] = [
  ev('d1', 'detonation', 5000, { type: 'plasma', actor: A, pos: { x: 1, y: 2, z: 3, from: 'event' } }),
  ev('d2', 'detonation', 9000, { type: 'frag', actor: B }),
  ev('k1', 'kill', 7000, { weapon: 'hinf_br75', actor: A, target: B }),
  ev('b1', 'ballPickup', 11000, { actor: A }),
  ev('b2', 'ballPickup', 12000, { actor: B }),
  ev('b3', 'ballPickup', 13000, { actor: { slot: 7, gamertag: 'Bot' } }),
  ev('s1', 'score', 14000, { actor: { team: 0 } }),
  ev('n1', 'knockback', 15000, { actor: B, target: A }),
]

const kill = { xuid: 'a', victimXuid: 'b', victimGamertag: 'Bravo', replayMs: 7000, weaponLabel: 'BR75', medals: [] }
const medal = { ms: 7100, xuid: 'a', name: 'Ace' }

function hook(player: string | null = 'a') {
  return renderHook(() =>
    useTimelineMarks({
      matchId: 'm1',
      doc: testReplayDoc(),
      player,
      kills: [kill as never],
      medals: [medal],
      nameOfXuid: (xuid: string) => (xuid === 'a' ? 'Alpha' : 'Bravo'),
    }),
  )
}

beforeEach(() => {
  window.localStorage.clear()
  vi.mocked(fetchLedger).mockResolvedValue({ events: LEDGER, clock: { frameIntervalMs: 33 } })
})

describe('useTimelineMarks', () => {
  it('draws the player\'s kills and deaths by default, medals off', async () => {
    const { result } = hook()
    await act(async () => {})
    expect(result.current.playerOn).toEqual({ kill: true, death: true, medal: false })
    // No medal marks while medals are off; the kill from the feed is there.
    expect(result.current.events.map((e) => [e.kind, e.ms])).toEqual([['kill', 7000]])
    expect(window.localStorage.getItem('it3d.timelineMarks')).toBeNull()
  })

  it('remembers a change under it3d.timelineMarks, and a fresh hook reads it back', async () => {
    const { result } = hook()
    await act(async () => {})
    act(() => result.current.togglePlayer('medal'))
    expect(result.current.playerOn.medal).toBe(true)
    expect(result.current.events.map((e) => e.ms)).toEqual([7000, 7100])
    expect(JSON.parse(window.localStorage.getItem('it3d.timelineMarks')!)).toEqual({
      player: ['kill', 'death', 'medal'],
      ledger: {},
    })
    const again = hook()
    await act(async () => {})
    expect(again.result.current.playerOn.medal).toBe(true)
  })

  it('checks a ledger kind, draws its events, and narrows to one type', async () => {
    const { result } = hook()
    await act(async () => {})
    expect(result.current.groups.map((g) => g.kind)).toEqual(['kill', 'detonation', 'knockback', 'score', 'ballPickup'])
    act(() => result.current.toggleLedger('detonation'))
    expect(result.current.ledgerOn('detonation')).toBe(true)
    // The selected player's detonation joins his kill, in time order; the other player's does not.
    expect(result.current.events.map((e) => e.ms)).toEqual([5000, 7000])
    act(() => result.current.setLedgerType('detonation', 'frag'))
    expect(result.current.events.map((e) => e.ms)).toEqual([7000])
    expect(JSON.parse(window.localStorage.getItem('it3d.timelineMarks')!)).toEqual({
      player: ['kill', 'death'],
      ledger: { detonation: { type: 'frag' } },
    })
  })

  it('with a player selected, an objective kind draws his events only; with nobody, everyone\'s', async () => {
    window.localStorage.setItem('it3d.timelineMarks', JSON.stringify({ player: [], ledger: { ballPickup: { type: '' } } }))
    const one = hook('a')
    await act(async () => {})
    expect(one.result.current.events.map((e) => e.ms)).toEqual([11000])
    const all = hook(null)
    await act(async () => {})
    expect(all.result.current.events.map((e) => e.ms)).toEqual([11000, 12000, 13000])
  })

  it('counts each menu kind the way the bar draws it: the player\'s events plus the match\'s own', async () => {
    const count = (h: ReturnType<typeof hook>, kind: string) => h.result.current.groups.find((g) => g.kind === kind)?.choices[0].count
    const one = hook('a')
    await act(async () => {})
    expect(count(one, 'ballPickup')).toBe(1)
    expect(count(one, 'detonation')).toBe(1)
    expect(count(one, 'score')).toBe(1)
    const all = hook(null)
    await act(async () => {})
    expect(count(all, 'ballPickup')).toBe(3)
    expect(count(all, 'detonation')).toBe(2)
    expect(count(all, 'score')).toBe(1)
  })

  it('keeps the match\'s own events (no player in them) and counts a pushed player, not a kill\'s victim', async () => {
    window.localStorage.setItem('it3d.timelineMarks', JSON.stringify({ player: [], ledger: { score: { type: '' }, knockback: { type: '' }, kill: { type: '' } } }))
    const asA = hook('a')
    await act(async () => {})
    // A's own kill, the team's score tick, and the push A took.
    expect(asA.result.current.events.map((e) => e.ms)).toEqual([7000, 14000, 15000])
    const asB = hook('b')
    await act(async () => {})
    // B was the kill's victim (his side is the death kind): only the score tick and the push he made.
    expect(asB.result.current.events.map((e) => e.ms)).toEqual([14000, 15000])
  })

  it('ignores the old event finder\'s key entirely', async () => {
    window.localStorage.setItem('it3d.eventFinder', JSON.stringify({ choice: 'detonation/frag', player: 'a' }))
    const { result } = hook()
    await act(async () => {})
    expect(result.current.playerOn).toEqual({ kill: true, death: true, medal: false })
    expect(result.current.ledgerOn('detonation')).toBe(false)
    expect(result.current.events.map((e) => e.ms)).toEqual([7000])
  })

  it('drops a remembered kind the match does not hold', async () => {
    window.localStorage.setItem('it3d.timelineMarks', JSON.stringify({ player: ['kill'], ledger: { objective: { type: '' } } }))
    const { result } = hook()
    await act(async () => {})
    expect(result.current.playerOn).toEqual({ kill: true, death: false, medal: false })
    expect(result.current.ledgerOn('objective')).toBe(false)
    // Only the player's own checked kill draws; the remembered kind adds nothing.
    expect(result.current.events.map((e) => [e.kind, e.ms])).toEqual([['kill', 7000]])
  })
})
