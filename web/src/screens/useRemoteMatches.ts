// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useRemoteMatches — loads "Your recent matches" (`GET /api/remote/matches`) and the local
 * store's match ids (`GET /api/matches`, reusing `fetchMatches`) whenever `signedIn` is true, so
 * each remote row can tell "Open" (already local) from "Fetch" (not yet). Exposes `refresh` for
 * the panel's own "Refresh" button and for after a fetch job completes.
 *
 * With a `gamertag`, the list is that player's recent matches instead of the account's own
 * (`?gamertag=`); changing it reloads, and a gamertag the service does not know ends in the
 * error "Gamertag not found".
 *
 * Loading is gated on `signedIn`: going from signed-in to signed-out clears the list rather than
 * leaving a stale one on screen (there is no account to have fetched it from any more).
 *
 * The page asks for the final scores of every row of each page the list fetches, as soon as it
 * arrives (`wantScores`, `GET /api/remote/scores`, one service stats call per match on the
 * server, no film download); they fill in when they arrive (`scores`, by match id), the list
 * never waits on them, and a row the service could not answer simply has no score. Answers are
 * kept for the app's lifetime per list (`scoreCache`), so a revisit does not ask again. `more()` reads further back in the history, a page of
 * older matches at a time (the map and mode filter's search).
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  ApiError,
  fetchMatches,
  fetchRemoteMatches,
  fetchRemoteScores,
  type MatchSummary,
  type RemoteMatch,
  type RemoteScore,
} from '../lib/api/standalone'
import { localMatchIdSet } from './matchSelectModel'

export type RemoteMatchesState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; matches: RemoteMatch[] }

/** The message shown when a searched gamertag names no player. */
export const GAMERTAG_NOT_FOUND = 'Gamertag not found'
/** The account's sign-in no longer works: only a new one helps. */
export const SIGN_IN_EXPIRED = 'Xbox sign-in expired: sign out, then sign in'
/** The server reached neither Xbox nor Halo. The account is still signed in. */
export const NO_CONNECTION = 'No connection to Xbox'
/** Halo answered, but not with a list (busy, down). */
export const SERVICE_DOWN = 'Halo service not answering right now'

function errorMessage(err: unknown, gamertag: string | null): string {
  if (!(err instanceof ApiError)) return String(err)
  if (gamertag && err.status === 404) return GAMERTAG_NOT_FOUND
  if (err.status === 401) return SIGN_IN_EXPIRED
  if (err.status === 502) return (err.body as { error?: string } | null)?.error === 'no connection' ? NO_CONNECTION : SERVICE_DOWN
  return err.message
}

// The server downloads a missing map picture in the background after the first list
// answer; this is how long the page waits before asking once more for the list.
const mapImageFollowUpDelayMs = 5000

export interface UseRemoteMatchesResult {
  state: RemoteMatchesState
  localIds: Set<string>
  /** The gamertag the settled state (ready or error) answers for, null for the account's own
   *  list. A caller compares it with the gamertag it asked for, so a list still holding the
   *  previous player's answer for a render is never shown under the new name. */
  loadedFor: string | null
  /** The final scores of the list's not-stored rows that have arrived, by match id, read from
   *  the side of the player the list is for. */
  scores: Record<string, RemoteScore>
  /** Asks for the scores of these not-stored rows (the ones on screen); an id already answered
   *  or already asked for is skipped. */
  wantScores: (ids: string[]) => void
  /** The list's history paging: `more()` appends the next page of older matches, `loadingMore`
   *  while one is on its way, `exhausted` once the service has no older match. */
  more: () => Promise<void>
  loadingMore: boolean
  exhausted: boolean
  refresh: () => Promise<void>
}

/** How many older matches one `more()` page asks for (the service's maximum). */
export const HISTORY_PAGE = 25

/** How many score requests (of up to HISTORY_PAGE ids each) run at once. */
const SCORE_REQUESTS_AT_ONCE = 2

/** Every score answered in this app session, by list (the gamertag, '' for the account's own)
 *  and match id: a finished match's score never changes, so a revisit reads it from here. */
const scoreCache = new Map<string, Record<string, RemoteScore>>()

function cachedScores(gt: string | null): Record<string, RemoteScore> {
  const key = gt ?? ''
  let got = scoreCache.get(key)
  if (!got) {
    got = {}
    scoreCache.set(key, got)
  }
  return got
}

/** Forgets every cached score (tests). */
export function clearScoreCache(): void {
  scoreCache.clear()
}

/** Keeps a refreshed first page ahead of the older pages already loaded, once each. */
function withOlder(first: RemoteMatch[], loaded: RemoteMatch[]): RemoteMatch[] {
  const ids = new Set(first.map((m) => m.id))
  return [...first, ...loaded.filter((m) => !ids.has(m.id))]
}

export function useRemoteMatches(signedIn: boolean, gamertag: string | null = null, onLocal?: (matches: MatchSummary[]) => void): UseRemoteMatchesResult {
  const [state, setState] = useState<RemoteMatchesState>({ phase: 'idle' })
  const [localIds, setLocalIds] = useState<Set<string>>(new Set())
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [scores, setScores] = useState<Record<string, RemoteScore>>(() => ({ ...cachedScores(gamertag) }))
  const [loadingMore, setLoadingMore] = useState(false)
  const [exhausted, setExhausted] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)
  // The list's own lifetime (one gamertag): the score and paging requests live on it, so the
  // refreshes a running build triggers every 2 s never cancel them.
  const listRef = useRef<{ controller: AbortController; gt: string | null } | null>(null)
  const matchesRef = useRef<RemoteMatch[]>([])
  const asked = useRef<Set<string>>(new Set())
  // The score batches waiting for a free request slot, and the requests running.
  const scoreQueue = useRef<string[][]>([])
  const scoreRunning = useRef(0)
  const scoresRef = useRef(scores)
  scoresRef.current = scores
  const pagingRef = useRef(false)
  const onLocalRef = useRef(onLocal)
  onLocalRef.current = onLocal

  const show = useCallback((matches: RemoteMatch[]) => {
    matchesRef.current = matches
    setState({ phase: 'ready', matches })
  }, [])

  // followUp marks the single scheduled follow-up itself, so it never schedules another:
  // a map whose image never downloads must not turn this into a 5 s polling loop.
  // keep (the follow-up and refresh, same list) leaves a ready list on screen while the new
  // answer loads, so the rows and the focused one do not blink away, and keeps the older pages
  // already read; a new gamertag does not.
  const load = useCallback(async (signal: AbortSignal, gt: string | null, followUp = false, keep = false) => {
    setState((s) => (keep && s.phase === 'ready' ? s : { phase: 'loading' }))
    await (async () => {
      try {
        const [remote, local] = await Promise.all([fetchRemoteMatches(signal, gt), fetchMatches(signal)])
        if (signal.aborted) return
        setLocalIds(localMatchIdSet(local))
        onLocalRef.current?.(local)
        setLoadedFor(gt)
        show(keep ? withOlder(remote, matchesRef.current) : remote)
        // A single follow-up, not a polling loop: when an entry came back without its map
        // picture (the server is downloading it), re-request the list once about 5 s later.
        if (!followUp && remote.some((m) => m.mapAssetId && !m.mapImageUrl)) {
          setTimeout(() => {
            if (!signal.aborted) void load(signal, gt, true, true)
          }, mapImageFollowUpDelayMs)
        }
      } catch (err) {
        if (signal.aborted) return
        setLoadedFor(gt)
        setState({ phase: 'error', message: errorMessage(err, gt) })
      }
    })()
  }, [show])

  useEffect(() => {
    // The scores are read from the listed player's side and the pages are that player's
    // history: a new list starts without either.
    matchesRef.current = []
    asked.current = new Set()
    scoreQueue.current = []
    scoreRunning.current = 0
    setScores({ ...cachedScores(gamertag) })
    setExhausted(false)
    setLoadingMore(false)
    pagingRef.current = false
    if (!signedIn) {
      setState({ phase: 'idle' })
      setLocalIds(new Set())
      return
    }
    const list = { controller: new AbortController(), gt: gamertag }
    listRef.current = list
    const controller = new AbortController()
    controllerRef.current = controller
    void load(controller.signal, gamertag)
    return () => {
      controller.abort()
      list.controller.abort()
    }
  }, [signedIn, gamertag, load])

  const refresh = useCallback(async () => {
    if (!signedIn) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    await load(controller.signal, gamertag, false, true)
  }, [signedIn, gamertag, load])

  // Runs queued score batches while fewer than SCORE_REQUESTS_AT_ONCE are in flight.
  const pumpScores = useCallback(() => {
    const list = listRef.current
    if (!list) return
    while (scoreRunning.current < SCORE_REQUESTS_AT_ONCE && scoreQueue.current.length > 0) {
      const batch = scoreQueue.current.shift()!
      scoreRunning.current++
      void fetchRemoteScores(batch, list.controller.signal, list.gt)
        .then((got) => {
          if (list.controller.signal.aborted) return
          Object.assign(cachedScores(list.gt), got)
          setScores((prev) => ({ ...prev, ...got }))
        })
        .catch(() => {
          // No scores is an acceptable answer: the rows show without them. A later ask may
          // try again.
          for (const id of batch) asked.current.delete(id)
        })
        .finally(() => {
          if (list.controller.signal.aborted || listRef.current !== list) return
          scoreRunning.current--
          pumpScores()
        })
    }
  }, [])

  const wantScores = useCallback((ids: string[]) => {
    const list = listRef.current
    if (!list) return
    const cached = cachedScores(list.gt)
    const missing = ids.filter((id) => !asked.current.has(id) && !scoresRef.current[id] && !cached[id])
    for (let i = 0; i < missing.length; i += HISTORY_PAGE) {
      const batch = missing.slice(i, i + HISTORY_PAGE)
      for (const id of batch) asked.current.add(id)
      scoreQueue.current.push(batch)
    }
    pumpScores()
  }, [pumpScores])

  const more = useCallback(async () => {
    const list = listRef.current
    if (!list || pagingRef.current || exhausted || matchesRef.current.length === 0) return
    pagingRef.current = true
    setLoadingMore(true)
    try {
      const page = await fetchRemoteMatches(list.controller.signal, list.gt, {
        start: matchesRef.current.length,
        count: HISTORY_PAGE,
      })
      if (list.controller.signal.aborted) return
      if (page.length < HISTORY_PAGE) setExhausted(true)
      show(withOlder(matchesRef.current, page))
    } catch {
      // The rows already loaded stay; the next ask tries the same page again.
    } finally {
      if (!list.controller.signal.aborted) {
        pagingRef.current = false
        setLoadingMore(false)
      }
    }
  }, [exhausted, show])

  return { state, localIds, loadedFor, scores, wantScores, more, loadingMore, exhausted, refresh }
}
