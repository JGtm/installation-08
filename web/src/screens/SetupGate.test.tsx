// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clockText, currentStep, leftText, SetupGate } from './SetupGate'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })
describe('SetupGate', () => {
  it('never starts a poll while the last one is unanswered', async () => {
    vi.useFakeTimers()
    const running = { phase: 'running', overall: 0, steps: [] }
    const fetcher = vi.fn((_url: string) => new Promise((resolve) => {
      setTimeout(() => resolve({ ok: true, json: async () => running }), 5000)
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<SetupGate><div>Match route</div></SetupGate>)
    // Just under 10 s: answers take 5 s, so only the first poll and the one after its answer start
    // (a poll every second regardless would have started ten).
    await act(async () => { await vi.advanceTimersByTimeAsync(9_900) })
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/setup/state').length).toBeLessThanOrEqual(2)
  })
  it('a poll that never answers holds the next one off 10 s, not for good', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn((_url: string) => new Promise(() => {}))
    vi.stubGlobal('fetch', fetcher)
    render(<SetupGate><div>Match route</div></SetupGate>)
    // Polls start at 0, 10 and 20 s: one per 10 s, not one per second and not one only.
    await act(async () => { await vi.advanceTimersByTimeAsync(25_000) })
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/setup/state').length).toBe(3)
  })
  it('lands on the match picker when setup finishes', async () => {
    window.location.hash = '#/'
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url === '/api/auth/state' ? { state: 'signed_out' } : (calls++ === 0 ? { phase: 'running', overall: 0.5, steps: [] } : { phase: 'ready', overall: 1, steps: [] }) })))
    render(<SetupGate><div>Match route</div></SetupGate>)
    await waitFor(() => expect(window.location.hash).toBe('#/matches'), { timeout: 5000 })
  })
  it('keeps a match URL when setup ran first (a launch opened on a match)', async () => {
    window.location.hash = '#/matches/abc'
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url === '/api/auth/state' ? { state: 'signed_out' } : (calls++ === 0 ? { phase: 'running', overall: 0.5, steps: [] } : { phase: 'ready', overall: 1, steps: [] }) })))
    render(<SetupGate><div>Match route</div></SetupGate>)
    await screen.findByText('Match route', undefined, { timeout: 5000 })
    expect(window.location.hash).toBe('#/matches/abc')
  })
  it('keeps a match URL when setup is already done', async () => {
    window.location.hash = '#/matches/abc'
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url === '/api/auth/state' ? { state: 'signed_out' } : { phase: 'ready', overall: 1, steps: [] } })))
    render(<SetupGate><div>Match route</div></SetupGate>)
    await screen.findByText('Match route')
    expect(window.location.hash).toBe('#/matches/abc')
  })
  it('blocks routes until ready and shows individual and overall progress', async () => {
    const state = { phase: 'running', overall: 0.25, steps: [{ key: 'icons', label: 'Icons', state: 'running', progress: 0.5 }] }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url === '/api/auth/state' ? { state: 'signed_out' } : state })))
    render(<SetupGate><div>Match route</div></SetupGate>)
    expect(screen.queryByText('Match route')).toBeNull()
    expect(await screen.findByTestId('setup-now')).toHaveTextContent(/^Icons$/)
    expect(screen.getByRole('progressbar', { name: 'Icons progress' }).getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByRole('progressbar', { name: 'Overall setup' }).getAttribute('aria-valuenow')).toBe('25')
    expect(state.steps.every((s) => !/\s/.test(s.label))).toBe(true)
  })
  it('tells what it is at, the time to go, and gives each step its place in the time', async () => {
    const state = {
      phase: 'running', overall: 0.4, left: 95,
      steps: [
        { key: 'coatings', label: 'Coatings', state: 'done', progress: 1, seconds: 2.4, expected: 0 },
        { key: 'icons', label: 'Icons', state: 'done', progress: 1, seconds: 12.2, expected: 10 },
        { key: 'ranks', label: 'Ranks', state: 'done', progress: 1, seconds: 0, expected: 1, skipped: true },
        { key: 'arms', label: 'Arms', state: 'running', progress: 0.7, seconds: 21, expected: 30, detail: 'Pieces 318/452' },
        { key: 'armor', label: 'Armor', state: 'pending', progress: 0, seconds: 0, expected: 60 },
      ],
    }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => state })))
    render(<SetupGate><div>Match route</div></SetupGate>)
    expect(await screen.findByTestId('setup-now')).toHaveTextContent('Arms · Pieces 318/4522 min left')
    // A step whose files were there has no row.
    expect(screen.queryByText('Ranks')).toBeNull()
    const place = (label: string) => {
      const span = screen.getByRole('progressbar', { name: `${label} progress` }).parentElement!
      return [span.style.left, span.style.width, span.closest('.bc-setup-row')!.querySelector('.bc-setup-time')!.textContent]
    }
    expect(place('Coatings')).toEqual(['0%', '0%', '0:02'])
    expect(place('Icons')).toEqual(['0%', '10%', '0:12'])
    expect(place('Arms')).toEqual(['10%', '30%', '0:21'])
    expect(place('Armor')).toEqual(['40%', '60%', '~1:00'])
  })
  it('names the longest step that runs, or the next one in line', () => {
    const step = (key: string, state: 'pending' | 'running' | 'done', expected: number) => ({ key, label: key, state, progress: 0, expected })
    expect(currentStep([step('coatings', 'running', 0), step('icons', 'running', 4), step('hud', 'pending', 9)])?.key).toBe('icons')
    expect(currentStep([step('icons', 'done', 4), step('hud', 'pending', 9), step('ranks', 'pending', 1)])?.key).toBe('hud')
    expect(currentStep([step('icons', 'done', 4)])).toBeUndefined()
  })
  it('writes times as the timeline does, and the time to go in round steps', () => {
    expect([0, 9.4, 61, 754].map(clockText)).toEqual(['0:00', '0:09', '1:01', '12:34'])
    expect([240, 100, 60, 52, 12, 0].map(leftText)).toEqual(['4 min left', '2 min left', '1 min left', '55 s left', '15 s left', '5 s left'])
  })
  it('shows failure and retries before opening the route', async () => {
    const failed = { phase: 'failed', overall: 0, steps: [{ key: 'icons', label: 'Icons', state: 'failed', progress: 0, error: 'broken' }] }
    const ready = { phase: 'ready', overall: 1, steps: [] }
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => ({ ok: true, json: async () => url === '/api/auth/state' ? { state: 'signed_out' } : init?.method === 'POST' ? ready : failed }))
    vi.stubGlobal('fetch', fetcher)
    render(<SetupGate><div>Match route</div></SetupGate>)
    expect(await screen.findByRole('alert')).toHaveTextContent('broken')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('Match route')).toBeTruthy())
    expect(fetcher).toHaveBeenCalledWith('/api/setup/retry', { method: 'POST' })
  })
})
