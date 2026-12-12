// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * saved — the Saved matches list the server keeps (`cmd/infinite-theater-3d/serve_saved.go`,
 * `<data>\saved.json`): `GET /api/saved` (newest saved first), `PUT /api/saved/{id}` with the
 * row's summary, `DELETE /api/saved/{id}`.
 */
import { serverUrl } from './client'

/** One saved match: its id, when it was saved, and the row's summary as it was saved (so the
 *  Saved tab can list it when it is off the online history page and not stored). */
export interface SavedMatch {
  matchId: string
  savedAt: string
  map?: string
  mode?: string
  modeName?: string
  modeCategory?: string
  time?: string
  mapImageUrl?: string
  mapAssetId?: string
  score?: string
  result?: string
}

/** The summary a save sends (the server sets `matchId` from the path and `savedAt` itself). */
export type SavedSummary = Omit<SavedMatch, 'matchId' | 'savedAt'>

async function errorOf(res: Response, what: string): Promise<Error> {
  let message = `HTTP ${res.status}`
  try {
    const body = (await res.json()) as { error?: string }
    if (body && typeof body.error === 'string') message = body.error
  } catch {
    /* not JSON */
  }
  return new Error(`${what}: ${message}`)
}

export async function fetchSaved(signal?: AbortSignal): Promise<SavedMatch[]> {
  const res = await fetch(serverUrl('/api/saved'), { signal })
  if (!res.ok) throw await errorOf(res, 'GET /api/saved')
  const body: unknown = await res.json()
  return Array.isArray(body) ? (body as SavedMatch[]) : []
}

export async function saveMatch(id: string, summary: SavedSummary): Promise<SavedMatch> {
  const res = await fetch(serverUrl(`/api/saved/${encodeURIComponent(id)}`), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(summary),
  })
  if (!res.ok) throw await errorOf(res, 'Save')
  return (await res.json()) as SavedMatch
}

export async function unsaveMatch(id: string): Promise<void> {
  const res = await fetch(serverUrl(`/api/saved/${encodeURIComponent(id)}`), { method: 'DELETE' })
  if (!res.ok && res.status !== 404) throw await errorOf(res, 'Unsave')
}
