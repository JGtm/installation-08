// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * matchIndex.test.ts — the match list while the server rebuilds its match index: each 202
 * answer's progress reaches the caller, and the list arrives once the server answers 200.
 */
import { afterEach, expect, it, vi } from 'vitest'

import { fetchMatches, type IndexingProgress } from './standalone'
import { indexingFraction, indexingLabel } from '../../screens/matchIndexModel'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('fetchMatches reports the index rebuild and returns the list after it', async () => {
  vi.useFakeTimers()
  const answers = [
    { ok: true, status: 202, json: async () => ({ indexing: { running: true, done: 10, total: 300 } }) },
    { ok: true, status: 202, json: async () => ({ indexing: { running: true, done: 250, total: 300 } }) },
    { ok: true, status: 200, json: async () => [{ matchId: 'abc' }] },
  ]
  vi.stubGlobal('fetch', vi.fn(async () => answers.shift()))
  const seen: IndexingProgress[] = []
  const done = fetchMatches(undefined, (p) => seen.push(p))
  await vi.runAllTimersAsync()
  expect(await done).toEqual([{ matchId: 'abc' }])
  expect(seen.map((p) => p.done)).toEqual([10, 250])
})

it('fetchMatches stops asking when aborted during a rebuild', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 202, json: async () => ({ indexing: { running: true, done: 1, total: 9 } }) })))
  const controller = new AbortController()
  const done = fetchMatches(controller.signal, () => controller.abort())
  await expect(done).rejects.toThrow()
})

it('indexing words and fraction', () => {
  expect(indexingLabel({ running: true, done: 1234, total: 5000 })).toBe('Reading the match store: 1,234 of 5,000 matches')
  expect(indexingFraction({ running: true, done: 50, total: 200 })).toBe(0.25)
  expect(indexingFraction({ running: true, done: 0, total: 0 })).toBeNull()
})
