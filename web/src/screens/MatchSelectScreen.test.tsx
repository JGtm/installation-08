// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MatchSelectScreen } from './MatchSelectScreen'

const mocked = vi.hoisted(() => ({
  state: 'missing-or-stale' as string,
  wantScores: (() => {}) as (ids: string[]) => void,
  signedIn: false,
  exhausted: false,
  more: (() => Promise.resolve()) as () => Promise<void>,
}))
vi.mock('./useAuthState', () => ({
  useAuthState: () => ({
    phase: mocked.signedIn ? { phase: 'signed_in', gamertag: 'Me' } : { phase: 'loading' },
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))
vi.mock('./useRemoteMatches', () => ({
  useRemoteMatches: () => ({
    state: {
      phase: 'ready',
      matches: [
        { id: 'remote', map: 'Remote', mode: '', time: '2026-01-02', mapBuild: { standard: { state: 'missing-or-stale' }, high: { state: mocked.state, position: 2 } } },
        { id: 'other', map: 'Other', mode: '', time: '2026-01-01' },
      ],
    },
    localIds: new Set(),
    loadedFor: null,
    scores: {},
    wantScores: mocked.wantScores,
    more: mocked.more,
    loadingMore: false,
    exhausted: mocked.exhausted,
    refresh: vi.fn(),
  }),
}))
const recheck = vi.hoisted(() => ({ fn: (() => {}) as () => void }))
vi.mock('./useUpdates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useUpdates')>()),
  useUpdates: () => ({ release: null, self: null, recheck: recheck.fn, apply: () => {} }),
}))
vi.mock('../ui/Screen', () => ({ Screen: ({ children, lead }: { children: React.ReactNode; lead?: React.ReactNode }) => <div>{lead}{children}</div> }))

// The list's row (FocusList's role=option), not the map dropdown's <option> of the same name.
async function listRow(name: RegExp): Promise<HTMLElement> {
  let row: HTMLElement | undefined
  await waitFor(() => {
    row = screen.queryAllByRole('option', { name }).find((e) => !(e instanceof HTMLOptionElement))
    expect(row).toBeTruthy()
  })
  return row!
}

function stubFetch(calls: string[], body: (url: string) => unknown = (url) => (url === '/api/matches' ? [] : { state: 'ready' })) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method || 'GET'} ${url}`)
    return { ok: true, status: 200, json: async () => body(url) }
  }))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); window.location.hash = ''; mocked.state = 'missing-or-stale'; mocked.wantScores = () => {}; mocked.signedIn = false; mocked.exhausted = false; mocked.more = () => Promise.resolve() })

describe('match library', () => {
  it('says the background server is not answering in plain words, with no program name or raw error', async () => {
    window.location.hash = '#/matches'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    render(<MatchSelectScreen />)
    await screen.findByText("Hindsight's background server is not answering. Close and reopen Hindsight.")
    expect(document.body.textContent).not.toMatch(/it3d|\.exe|127\.0\.0\.1|Failed to fetch/)
    expect(warn).toHaveBeenCalledWith('match list: server not reachable:', 'Failed to fetch')
    warn.mockRestore()
  })

  it('selects on click, opens on double-click by fetching and building at the chosen quality', async () => {
    localStorage.setItem('replay-texture-quality', 'high')
    window.location.hash = '#/matches'
    const calls: string[] = []
    stubFetch(calls, (url) => (url === '/api/matches' ? [] : url.endsWith('/fetch') ? { state: 'ready' } : { state: 'queued' }))
    render(<MatchSelectScreen />)
    const row = await listRow(/Other/i)
    expect(screen.queryByRole('button', { name: 'Fetch' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'SQ' })).toBeNull()
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('heading', { name: 'Other' })).toBeTruthy()
    expect(screen.getByText(/Downloads the film and builds the map first \(about 8 min\), then opens\./)).toBeTruthy()
    expect(calls.filter((c) => c.startsWith('POST'))).toEqual([])
    fireEvent.doubleClick(row)
    await waitFor(() => expect(calls).toContain('POST /api/matches/other/variant/build?quality=high'))
    expect(calls.indexOf('POST /api/matches/other/fetch')).toBeLessThan(calls.indexOf('POST /api/matches/other/mesh/build?quality=high'))
    expect(window.location.hash).toBe('#/matches')
  })

  it('shows a running build on Open and cancels it', async () => {
    mocked.state = 'queued'
    localStorage.setItem('replay-texture-quality', 'high')
    const calls: string[] = []
    stubFetch(calls, (url) => (url === '/api/matches' ? [] : {}))
    render(<MatchSelectScreen />)
    const row = await listRow(/Remote/i)
    expect(within(row).getByText('Queued (2)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(calls).toContain('POST /api/matches/remote/mesh/cancel?quality=high'))
    expect(calls).toContain('POST /api/matches/remote/variant/cancel?quality=high')
  })

  it('asks the server to check for updates again on open', async () => {
    const fn = vi.fn()
    recheck.fn = fn
    stubFetch([])
    render(<MatchSelectScreen />)
    await listRow(/Remote/i)
    expect(fn).toHaveBeenCalledTimes(1)
    recheck.fn = () => {}
  })

  it('opens a match ID typed in the search field', async () => {
    const calls: string[] = []
    stubFetch(calls)
    render(<MatchSelectScreen />)
    await listRow(/Remote/i)
    fireEvent.change(screen.getByRole('textbox', { name: 'Gamertag or match ID' }), { target: { value: 'https://x/0DD0A1B2-0000-4000-8000-00000000ABCD' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(window.location.hash).toBe('#/matches/0dd0a1b2-0000-4000-8000-00000000abcd')
  })

  it('asks for the scores of every fetched row at once', async () => {
    const asked: string[][] = []
    mocked.wantScores = (ids) => { asked.push(ids) }
    stubFetch([])
    render(<MatchSelectScreen />)
    await listRow(/Remote/i)
    expect(asked[0]).toEqual(['remote', 'other'])
  })

  it('ends the unfiltered list with Load older matches, reached by arrows and Enter or a click', async () => {
    mocked.signedIn = true
    const more = vi.fn(() => Promise.resolve())
    mocked.more = more
    stubFetch([])
    render(<MatchSelectScreen />)
    const older = await listRow(/Load older matches/i)
    fireEvent.click(within(older).getByText('Load older matches'))
    expect(more).toHaveBeenCalledTimes(1)
    // From the first row, Down twice lands on it and Enter loads the next page.
    fireEvent.click(await listRow(/Remote/i))
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(older).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(more).toHaveBeenCalledTimes(2)
    expect(window.location.hash).toBe('')
  })

  it('ends an exhausted list with a quiet line and no load control', async () => {
    mocked.signedIn = true
    mocked.exhausted = true
    const more = vi.fn(() => Promise.resolve())
    mocked.more = more
    stubFetch([])
    render(<MatchSelectScreen />)
    const end = await listRow(/No older matches/i)
    expect(screen.queryByText('Load older matches')).toBeNull()
    fireEvent.click(end)
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(more).not.toHaveBeenCalled()
  })

  it('has no older-matches row when signed out', async () => {
    stubFetch([])
    render(<MatchSelectScreen />)
    await listRow(/Remote/i)
    expect(screen.queryByText(/older matches/i)).toBeNull()
  })

  it('puts Import film in the bottom bar and no Sign out in the list column', async () => {
    stubFetch([])
    render(<MatchSelectScreen />)
    await listRow(/Remote/i)
    expect(screen.getByRole('button', { name: /Import film/i })).toBeTruthy()
    expect(screen.queryByText('Select a match')).toBeNull()
    expect(screen.queryByText(/My matches/i)).toBeNull()
  })
})
