// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Screen.test.tsx — a running build never moves the page: the frame has the same elements and
 * classes with a build as without one, the indicator lives inside the header's free room, it
 * cancels from there, and a page that shows its own progress leaves it out. `fetch` is mocked.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Screen } from './Screen'

const IDLE = { active: null, queued: [] }
const BUSY = {
  active: { key: 'forge_hash', label: 'Streets map', matchId: 'abc', step: 'Streets map' },
  queued: [{ key: 'weapons', label: 'Weapons' }],
}

/** A server whose build queue is `body`; every call is recorded as "METHOD url". */
function serve(body: unknown) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    return { ok: true, status: 200, json: async () => (url === '/api/builds' ? body : {}) } as Response
  }))
  return calls
}

function page(builds?: boolean) {
  return render(
    <Screen
      id="page"
      gamertag="Player One"
      onSignOut={() => {}}
      crumb="Matches"
      backdropUrl={null}
      leftControl={<span className="left" />}
      topBarControl={<span className="notice" />}
      builds={builds}
    >
      <div className="body" />
    </Screen>,
  )
}

/** The page's elements and classes in order, without the indicator itself. */
function frame(): string[] {
  return [...document.body.querySelectorAll('*')]
    .filter((el) => !el.closest('[data-testid="build-activity"]'))
    .map((el) => `${el.tagName} ${el.getAttribute('class') ?? ''}`)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Screen while something builds', () => {
  it('has the same frame and classes with a build as without one', async () => {
    const idle = serve(IDLE)
    page()
    await waitFor(() => expect(idle).toContain('GET /api/builds'))
    expect(screen.queryByTestId('build-activity')).toBeNull()
    const without = frame()
    cleanup()

    serve(BUSY)
    page()
    await screen.findByTestId('build-activity')
    expect(frame()).toEqual(without)
    expect(document.body.className).toBe('')
    expect(document.documentElement.className).toBe('')
  })

  it('keeps the indicator inside the header\'s free room, whose width the indicator cannot set', async () => {
    serve(BUSY)
    page()
    const indicator = await screen.findByTestId('build-activity')
    expect(indicator.parentElement).toHaveClass('bc-spacer')
    const css = readFileSync(join(__dirname, 'broadcast.css'), 'utf8')
    expect(css).toMatch(/\.bc-topbar \.bc-spacer \{ flex: 1; min-width: 0;/)
    // No state on <body> moves the page's or the player's frame.
    expect(css).not.toMatch(/body\.[\w-]+ \.bc-(stage|player)\b/)
  })

  it('cancels a build from the header', async () => {
    const calls = serve(BUSY)
    page()
    fireEvent.click(await screen.findByRole('button', { name: /Building: Streets map/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(calls).toContain('POST /api/matches/abc/mesh/cancel?quality=standard'))
  })

  it('leaves the indicator out of a page that shows its own progress, and asks nothing', async () => {
    const calls = serve(BUSY)
    page(false)
    await Promise.resolve()
    expect(calls).toEqual([])
    expect(screen.queryByTestId('build-activity')).toBeNull()
  })
})
