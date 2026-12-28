// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  BUSY_MESSAGE,
  FETCH_FAILED_MESSAGE,
  FETCH_NETWORK_MESSAGE,
  FETCH_NOT_FOUND_MESSAGE,
  FETCH_NOT_READY_MESSAGE,
  FETCH_SERVICE_MESSAGE,
  FETCH_SIGNED_OUT_MESSAGE,
  FETCH_UNREADABLE_MESSAGE,
  fetchFailureText,
  FILM_GONE_MESSAGE,
  matchNotFetchedView,
  NOT_FETCHED_MESSAGE,
  READ_ONLY_MESSAGE,
  SIGN_IN_MESSAGE,
} from './matchNotFetchedModel'
import type { AuthPhase } from './useAuthState'

const signedIn: AuthPhase = { phase: 'signed_in', gamertag: 'Chief' }
const signedOut: AuthPhase = { phase: 'signed_out' }
const idle = { phase: 'idle' } as const

describe('matchNotFetchedView', () => {
  it('offers the fetch to a signed-in account', () => {
    const v = matchNotFetchedView(signedIn, false, idle, false)
    expect(v).toMatchObject({ message: NOT_FETCHED_MESSAGE, action: 'fetch', actionLabel: 'Fetch this match', progress: null, bad: false })
  })

  it('asks a signed-out user to sign in, and offers nothing on a read-only server', () => {
    expect(matchNotFetchedView(signedOut, false, idle, false)).toMatchObject({ message: SIGN_IN_MESSAGE, action: 'signin', actionLabel: 'Sign in' })
    expect(matchNotFetchedView({ phase: 'failed', error: 'x' }, false, idle, false).action).toBe('signin')
    expect(matchNotFetchedView(signedOut, true, idle, false)).toMatchObject({ message: READ_ONLY_MESSAGE, action: null })
    expect(matchNotFetchedView({ phase: 'loading' }, false, idle, false).action).toBeNull()
  })

  it('reports the real progress of each fetch step', () => {
    expect(matchNotFetchedView(signedIn, false, { phase: 'queued', position: 1 }, false).progress).toEqual({ label: 'Queued…', fraction: null })
    expect(matchNotFetchedView(signedIn, false, { phase: 'queued', position: 3 }, false).progress?.label).toBe('Queued (position 3)…')
    expect(matchNotFetchedView(signedIn, false, { phase: 'downloading', done: 3, total: 12 }, false).progress).toEqual({
      label: 'Downloading the film… 3/12',
      fraction: 0.25,
    })
    expect(matchNotFetchedView(signedIn, false, { phase: 'downloading', done: 0, total: 0 }, false).progress).toEqual({
      label: 'Downloading the film…',
      fraction: null,
    })
    expect(matchNotFetchedView(signedIn, false, { phase: 'building' }, false).progress).toEqual({ label: 'Building the replay…', fraction: null })
    const inFlight = matchNotFetchedView(signedIn, false, { phase: 'building' }, false)
    expect(inFlight.action).toBeNull()
  })

  it('says the server is busy after a 409, also while the queue reads idle', () => {
    expect(matchNotFetchedView(signedIn, false, { phase: 'blocked' }, true)).toMatchObject({ message: BUSY_MESSAGE, action: null, bad: true })
    expect(matchNotFetchedView(signedIn, false, idle, true)).toMatchObject({ message: BUSY_MESSAGE, action: null })
  })

  it('words the failures: film gone, sign-in failed, anything else with a retry', () => {
    expect(matchNotFetchedView(signedIn, false, { phase: 'failed', error: 'film not available' }, false)).toMatchObject({ message: FILM_GONE_MESSAGE, action: null, bad: true })
    expect(matchNotFetchedView(signedOut, false, { phase: 'failed', error: 'sign-in failed: no token' }, false)).toMatchObject({ message: SIGN_IN_MESSAGE, action: 'signin' })
    // Signed in already: signing in again changes nothing, so the page offers another try.
    expect(matchNotFetchedView(signedIn, false, { phase: 'failed', error: 'sign-in failed: expired' }, false).action).toBe('retry')
    expect(matchNotFetchedView(signedIn, false, { phase: 'failed', error: 'boom' }, false)).toMatchObject({ message: FETCH_FAILED_MESSAGE, action: 'retry', actionLabel: 'Try again' })
  })
})

describe('fetchFailureText', () => {
  it('maps each known failure kind to a plain sentence', () => {
    expect(fetchFailureText('film not available')).toBe(FILM_GONE_MESSAGE)
    expect(fetchFailureText('film: Halo service returned HTTP 404')).toBe(FETCH_NOT_FOUND_MESSAGE)
    expect(fetchFailureText('sign-in failed: token expired')).toBe(FETCH_SIGNED_OUT_MESSAGE)
    expect(fetchFailureText('stats: Halo service returned HTTP 401')).toBe(FETCH_SIGNED_OUT_MESSAGE)
    expect(fetchFailureText('film: Halo service returned HTTP 429')).toBe(FETCH_SERVICE_MESSAGE)
    expect(fetchFailureText('film: Halo service returned HTTP 503')).toBe(FETCH_SERVICE_MESSAGE)
    expect(fetchFailureText('film: service request failed')).toBe(FETCH_NETWORK_MESSAGE)
    expect(fetchFailureText('dial tcp: lookup example.invalid: no such host')).toBe(FETCH_NETWORK_MESSAGE)
    expect(fetchFailureText('invalid compressed film chunk')).toBe(FETCH_FAILED_MESSAGE)
    expect(fetchFailureText('disk full')).toContain('disk')
    expect(fetchFailureText('film download failed: film is not finalized')).toBe(FETCH_NOT_READY_MESSAGE)
    expect(fetchFailureText('replay build failed: the film decoder crashed: panic: x')).toContain('report it')
    expect(fetchFailureText('replay build failed: film chunks unreadable: x')).toBe(FETCH_UNREADABLE_MESSAGE)
  })

  it('does not call a lost connection an expired sign-in', () => {
    const offline = 'sign-in failed: authentication request failed'
    expect(fetchFailureText(offline)).toBe(FETCH_NETWORK_MESSAGE)
    expect(fetchFailureText('sign-in failed: authentication service returned HTTP 503: authentication service unavailable')).toBe(FETCH_SERVICE_MESSAGE)
    expect(matchNotFetchedView(signedOut, false, { phase: 'failed', error: offline }, false)).toMatchObject({ message: FETCH_NETWORK_MESSAGE, action: 'retry' })
  })

  it('never shows the raw server text', () => {
    for (const raw of ['film: Halo service returned HTTP 500', 'boom', 'sign-in failed: AADSTS70000']) {
      const text = fetchFailureText(raw)
      expect(text).not.toContain(raw)
      expect(text).not.toMatch(/HTTP|AADSTS|boom/)
    }
  })
})
