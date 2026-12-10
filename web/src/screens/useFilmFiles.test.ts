// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useFilmFiles.test.ts — the import hook: a cancelled dialog goes back to idle, needs_map offers
 * the maps and re-posts the same path with the chosen map, the job is followed through the fetch
 * state until ready (onReady gets the id), and an error code becomes a message.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { exportFilm, filmErrorText, importFraction, useFilmExport, useFilmImport } from './useFilmFiles'

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as Response
}

describe('useFilmImport', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('goes back to idle when the dialog is cancelled', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ cancelled: true })))
    const { result } = renderHook(() => useFilmImport(() => {}))
    await act(async () => {
      result.current.start()
    })
    expect(result.current.state).toEqual({ phase: 'idle' })
  })

  it('asks for the map, re-posts with it, and follows the job to ready', async () => {
    const bodies: unknown[] = []
    let polls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/films/import') {
          const body = init?.body ? JSON.parse(String(init.body)) : undefined
          bodies.push(body)
          if (!body) return jsonResponse({ error: 'needs_map', path: 'C:\\f.film', maps: ['Aquarius', 'Bazaar'] }, 409)
          return jsonResponse({ state: 'copying', matchId: 'abc', done: 0, total: 4 }, 202)
        }
        if (url === '/api/matches/abc/fetch/state') {
          polls++
          return jsonResponse(polls < 2 ? { state: 'building', matchId: 'abc', done: 4, total: 4 } : { state: 'ready', matchId: 'abc' })
        }
        throw new Error(`unmocked ${url}`)
      }),
    )
    const ready = vi.fn()
    const { result } = renderHook(() => useFilmImport(ready, 100))
    await act(async () => {
      result.current.start()
    })
    expect(result.current.state).toEqual({ phase: 'needs_map', path: 'C:\\f.film', maps: ['Aquarius', 'Bazaar'] })
    await act(async () => {
      result.current.chooseMap('Bazaar')
    })
    expect(bodies[1]).toEqual({ path: 'C:\\f.film', map: 'Bazaar' })
    expect(result.current.state).toMatchObject({ phase: 'working', matchId: 'abc', step: 'copying' })
    expect(importFraction(result.current.state)).toBe(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(result.current.state).toMatchObject({ phase: 'working', step: 'building' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(result.current.state).toEqual({ phase: 'done', matchId: 'abc' })
    expect(ready).toHaveBeenCalledWith('abc')
  })

  it('turns an error code into a message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'not_a_film', detail: 'x' }, 400)))
    const { result } = renderHook(() => useFilmImport(() => {}))
    await act(async () => {
      result.current.start()
    })
    expect(result.current.state).toMatchObject({ phase: 'error' })
    expect((result.current.state as { message: string }).message).toContain('not a Halo theater film')
  })
})

describe('exportFilm', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('returns the saved path', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ path: 'D:\\a.film' })))
    expect(await exportFilm('abc')).toEqual({ path: 'D:\\a.film' })
  })
})

describe('useFilmExport', () => {
  it('runs the export and reports each outcome as its note', async () => {
    // Defer the fetch so the "Exporting…" note is observable before the result lands.
    let resolveFetch: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { resolveFetch = r })))
    const { result } = renderHook(() => useFilmExport())
    expect(result.current.note).toBeNull()
    await act(async () => {
      result.current.start('abc')
    })
    expect(result.current.note).toBe('Exporting…')
    await act(async () => {
      resolveFetch(jsonResponse({ path: 'D:\\a.film' }))
      await Promise.resolve()
    })
    expect(result.current.note).toBe('Saved D:\\a.film')
    act(() => result.current.dismiss())
    expect(result.current.note).toBeNull()
  })

  it('a cancelled dialog leaves no note; a failure says so', async () => {
    let resolveFetch: (r: Response) => void = () => {}
    const pending = () => new Promise<Response>((r) => { resolveFetch = r })
    vi.stubGlobal('fetch', vi.fn(() => pending()))
    const { result } = renderHook(() => useFilmExport())
    await act(async () => {
      result.current.start('abc')
    })
    await act(async () => {
      resolveFetch(jsonResponse({ cancelled: true }))
      await Promise.resolve()
    })
    expect(result.current.note).toBeNull()
    await act(async () => {
      result.current.start('abc')
    })
    await act(async () => {
      resolveFetch(jsonResponse({ error: 'dialog_failed' }, 500))
      await Promise.resolve()
    })
    expect(result.current.note).toBe('Could not open the save dialog. Try again, or restart Hindsight.')
    vi.unstubAllGlobals()
  })
})

describe('filmErrorText', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('says a plain sentence for each known code', () => {
    expect(filmErrorText('dialog_failed', 'import')).toBe('Could not open the file dialog. Try again, or restart Hindsight.')
    expect(filmErrorText('dialog_failed', 'export')).toBe('Could not open the save dialog. Try again, or restart Hindsight.')
    expect(filmErrorText('export_failed', 'export')).toContain('could not be saved')
    expect(filmErrorText('not_a_film', 'import')).toBe('That file is not a Halo theater film.')
  })

  it('passes the server refusals that are sentences through', () => {
    expect(filmErrorText('The match folder is not available.', 'import')).toBe('The match folder is not available.')
  })

  it('never shows a raw system error, and logs it', () => {
    for (const raw of ['file dialog: Show 0x80070005', 'HTTP 502', 'TypeError: Failed to fetch', new Error('boom')]) {
      const text = filmErrorText(raw, 'export')
      expect(text).toBe('The film could not be exported. Try again.')
    }
    expect(console.warn).toHaveBeenCalled()
  })
})
