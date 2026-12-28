// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * signInFlow.test.tsx — signing in from Home (`#/matches?signin=1`) on the real match list and the
 * real `useAuthState`, against a server that answers as `authroutes.go` does: one sign-in asks for
 * one code, whatever happens to it, and a failed one says why.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MatchSelectScreen } from './MatchSelectScreen'

vi.mock('./useUpdates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useUpdates')>()),
  useUpdates: () => ({ release: null, self: null, recheck: () => {}, apply: () => {} }),
}))
vi.mock('../ui/Screen', () => ({ Screen: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

type Body = Record<string, unknown>
const PENDING: Body = { state: 'pending', verificationUri: 'https://microsoft.com/link', userCode: 'ABCD1234', expiresAt: '2099-01-01T00:00:00Z' }

/** A server whose sign-in answers `onLogin`; `server.state` is what the state route says. */
function serve(onLogin: () => Body) {
  const server = { state: { state: 'signed_out' } as Body, logins: 0, remote: { status: 200, body: [] as unknown } }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    let body: unknown = []
    let status = 200
    if (url === '/api/auth/state') body = server.state
    else if (url === '/api/auth/login') {
      server.logins++
      body = server.state = onLogin()
    } else if (url === '/api/auth/logout') body = server.state = { state: 'signed_out' }
    else if (url.startsWith('/api/remote/matches')) ({ status, body } = server.remote)
    return { ok: status < 400, status, json: async () => body }
  }))
  return server
}

const settle = () => new Promise((r) => setTimeout(r, 300))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('signing in from Home', () => {
  it('asks once when the sign-in fails, says why, and tries again only when asked', async () => {
    window.location.hash = '#/matches?signin=1'
    const server = serve(() => ({ state: 'failed', error: 'x', reason: 'offline' }))
    render(<MatchSelectScreen />)
    await screen.findByText('No connection to Microsoft or Xbox')
    await settle()
    expect(server.logins).toBe(1)
    expect(window.location.hash).toBe('#/matches')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(server.logins).toBe(2))
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await settle()
    expect(server.logins).toBe(2)
  })

  it('asks for no second code after Cancel', async () => {
    window.location.hash = '#/matches?signin=1'
    const server = serve(() => PENDING)
    render(<MatchSelectScreen />)
    await screen.findByText('ABCD1234')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await settle()
    expect(server.logins).toBe(1)
  })

  it('lists the matches once signed in, and says so when Xbox cannot be reached', async () => {
    window.location.hash = '#/matches?signin=1'
    const server = serve(() => ({ state: 'signed_in', gamertag: 'Chief' }))
    server.remote = { status: 502, body: { error: 'no connection' } }
    render(<MatchSelectScreen />)
    await screen.findAllByText(/No connection to Xbox/)
    await settle()
    expect(server.logins).toBe(1)
    expect(document.body.textContent).not.toMatch(/sign in required|api\/remote/)
  })
})