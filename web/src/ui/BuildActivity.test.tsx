// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * BuildActivity.test.tsx — the header's build indicator: the view reduced from GET /api/builds,
 * hidden while idle, the label (with the build's own count when it has one) and queue count while
 * a build runs, the tooltip listing the queue, and the polling back to hidden when the build ends.
 * `fetch` is mocked.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BuildActivity } from './BuildActivity'
import { buildActivityView } from './buildActivityModel'

const IDLE = { active: null, queued: [] }
const BUSY = {
  active: { key: 'variant:m', label: 'Vacancy Forge layer', elapsedMs: 1200 },
  queued: [{ key: 'weapons', label: 'Weapons' }, { key: 'spartan-pieces', label: 'Armor' }],
}

function sequence(bodies: unknown[]) {
  let i = 0
  return vi.fn(async (url: string) => {
    if (url !== '/api/builds') return { ok: false, status: 404, json: async () => ({}) } as Response
    const body = bodies[Math.min(i++, bodies.length - 1)]
    return { ok: true, status: 200, json: async () => body } as Response
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('buildActivityView', () => {
  it('is null when idle or unreadable', () => {
    expect(buildActivityView(IDLE)).toBeNull()
    expect(buildActivityView(null)).toBeNull()
  })

  it('names the active build, counts the queue and lists it in the tooltip', () => {
    expect(buildActivityView(BUSY)).toEqual({
      label: 'Vacancy Forge layer',
      queued: 2,
      title: 'Building: Vacancy Forge layer\nQueued:\n1. Weapons\n2. Armor',
      jobs: [BUSY.active, ...BUSY.queued],
    })
    expect(buildActivityView({ ...BUSY, queued: [] })).toEqual({ label: 'Vacancy Forge layer', queued: 0, title: 'Building: Vacancy Forge layer', jobs: [BUSY.active] })
  })

  it('counts the items of a build that reports them, and keeps the plain name in the list', () => {
    const active = { key: 'weapons', label: 'Weapons', step: 'Weapons 84/190' }
    expect(buildActivityView({ active, queued: [] })).toEqual({ label: 'Weapons 84/190', queued: 0, title: 'Building: Weapons 84/190', jobs: [active] })
  })
})

describe('BuildActivity', () => {
  it('cancels a build through the match the server names, asking nothing per stored match', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method || 'GET'} ${url}`)
      const body = url === '/api/builds' ? { active: { key: 'forge_hash.high', label: 'Forge', matchId: 'abc' }, queued: [{ key: 'weapons', label: 'Weapons' }] } : {}
      return { ok: true, status: 200, json: async () => body }
    }))
    render(<BuildActivity pollMs={{ active: 1000, idle: 1000 }} />)
    fireEvent.click(await screen.findByRole('button', { name: /Building: Forge/ }))
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1)
    expect(calls.filter((c) => !c.endsWith('/api/builds'))).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(calls).toContain('POST /api/matches/abc/mesh/cancel?quality=high'))
    expect(calls).toContain('POST /api/matches/abc/variant/cancel?quality=high')
  })
  it('shows the build with its queue, then hides when the server is idle again', async () => {
    const mock = sequence([BUSY, IDLE])
    vi.stubGlobal('fetch', mock)
    render(<BuildActivity pollMs={{ active: 40, idle: 1000 }} />)
    const el = await screen.findByTestId('build-activity')
    expect(el.textContent).toContain('Building: Vacancy Forge layer')
    expect(el.textContent).toContain('· 2 queued')
    expect(el.getAttribute('title')).toContain('1. Weapons')
    await waitFor(() => expect(screen.queryByTestId('build-activity')).toBeNull())
  })

  it('follows the count while the build runs, and the next build does not open the list by itself', async () => {
    const counting = (step: string) => ({ active: { key: 'weapons', label: 'Weapons', step }, queued: [] })
    let body: unknown = counting('Weapons 84/190')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as Response))
    render(<BuildActivity pollMs={{ active: 20, idle: 20 }} />)
    fireEvent.click(await screen.findByRole('button', { name: /Building: Weapons 84\/190/ }))
    expect(screen.getByRole('button', { name: /Building/ }).getAttribute('aria-expanded')).toBe('true')
    body = counting('Weapons 120/190')
    await waitFor(() => expect(screen.getByTestId('build-activity').textContent).toContain('Weapons 120/190'))
    expect(screen.getByRole('button', { name: /Building/ }).getAttribute('aria-expanded')).toBe('true')
    body = IDLE
    await waitFor(() => expect(screen.queryByTestId('build-activity')).toBeNull())
    body = counting('Weapons 1/190')
    expect((await screen.findByRole('button', { name: /Building/ })).getAttribute('aria-expanded')).toBe('false')
  })

  it('renders nothing while idle, and nothing for a server without the route', async () => {
    const mock = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }) as Response)
    vi.stubGlobal('fetch', mock)
    render(<BuildActivity pollMs={{ active: 40, idle: 1000 }} />)
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('build-activity')).toBeNull()
  })

  it('omits the queue count when nothing waits', async () => {
    vi.stubGlobal('fetch', sequence([{ ...BUSY, queued: [] }]))
    render(<BuildActivity pollMs={{ active: 1000, idle: 1000 }} />)
    const el = await screen.findByTestId('build-activity')
    expect(el.textContent).not.toContain('queued')
  })
})
