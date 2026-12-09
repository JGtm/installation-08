// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backgroundMaps, buildMap, cancelMap, fetchFilm, recentMaps } from './mapBuilds'
import type { MatchRow } from './matchSelectModel'

afterEach(() => vi.unstubAllGlobals())
describe('map builds', () => {
  it('takes the five newest distinct maps', () => {
    const rows = ['a', 'a', 'b', 'c', 'd', 'e', 'f'].map((map, i) => ({ kind: 'remote', id: `${i}`, match: { id: `${i}`, map, mode: '', time: '' } }) as MatchRow)
    expect(recentMaps(rows).map(row => row.id)).toEqual(['0', '2', '3', '4', '5'])
  })
  it('prefers a stored match and skips ready maps among those five', () => {
    const remote = (id: string, map: string): MatchRow => ({ kind: 'remote', id, match: { id, map, mode: '', time: '' } })
    const rows: MatchRow[] = [remote('new-a', 'a'), remote('b', 'b'), remote('c', 'c'), remote('d', 'd'), remote('e', 'e'), remote('f', 'f'), { kind: 'stored', id: 'old-a', match: { matchId: 'old-a', mapName: 'a', mapModule: 'a', build: '', durationMs: 0, players: [], importedAt: '', mapBuild: { standard: { state: 'ready' }, high: { state: 'missing-or-stale' } } } }]
    expect(backgroundMaps(rows, 'standard').map(row => row.id)).toEqual(['b', 'c', 'd', 'e'])
    expect(backgroundMaps(rows, 'high').map(row => row.id)).toEqual(['old-a', 'b', 'c', 'd', 'e'])
  })
  it('fetches the film and requests both layers at high quality', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method || 'GET'} ${url}`)
      return { ok: true, json: async () => url.endsWith('/fetch') ? { state: 'ready' } : { state: 'absent' } }
    }))
    await fetchFilm('id')
    await buildMap('id', 'high')
    expect(calls).toEqual(['POST /api/matches/id/fetch', 'POST /api/matches/id/mesh/build?quality=high', 'GET /api/matches/id/variant/state?quality=high', 'POST /api/matches/id/variant/build?quality=high'])
  })
  it('cancels both layers, tolerating a layer that is not running', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: false, status: 404 }))
    vi.stubGlobal('fetch', fetcher)
    await cancelMap('id', 'standard')
    expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/matches/id/mesh/cancel?quality=standard', '/api/matches/id/variant/cancel?quality=standard'])
  })
})
