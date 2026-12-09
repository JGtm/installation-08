// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useSelfUpdate — the private update channel's state for the home screen's update notice
 * (`GET /api/update/self`, `POST /api/update/self/apply`, cmd/infinite-theater-3d/self_update.go).
 * A build without a channel answers enabled false and the notice stays the public release link.
 * Asked on mount, once more after the server's first check has run, and every second while an
 * update is being applied (download progress).
 */
import { useCallback, useEffect, useState } from 'react'

export interface SelfUpdateState {
  enabled: boolean
  available: boolean
  version?: string
  notes?: string
  /** idle, downloading, installing, restarting or failed. */
  phase: string
  done: number
  total: number
  error?: string
  /** The download link, for fetching the update by hand after a failure. */
  download?: string
}

const BUSY = new Set(['downloading', 'installing', 'restarting'])

/** How many words of an update's notes the top bar shows before the ellipsis: the notes can be a
 *  whole changelog, so the notice never shows them all. */
export const NOTES_WORDS = 5

/** shortNotes: the first `words` words of the notes, with an ellipsis when there are more (any
 *  comma or semicolon ending the last kept word goes, so it reads "colors…", not "colors,…"). */
export function shortNotes(notes: string, words = NOTES_WORDS): string {
  const all = notes.trim().split(/\s+/).filter(Boolean)
  if (all.length <= words) return all.join(' ')
  return all.slice(0, words).join(' ').replace(/[,;:.\s]+$/, '') + '…'
}

/** The words after the "Update available" link: the version and the start of its notes. */
export function updateDetail(version: string | undefined, notes?: string): string {
  const v = version ?? ''
  const n = notes ? shortNotes(notes) : ''
  return n ? `${v} · ${n}` : v
}

/** The notice's text for a state while an update is downloading, installing, restarting or has
 *  failed; null when there is nothing to show, or for an update not started (the top bar draws that
 *  one as the "Update available" link and `updateDetail`). */
export function selfUpdateLabel(s: SelfUpdateState | null): string | null {
  if (!s || !s.enabled || !s.available) return null
  switch (s.phase) {
    case 'downloading':
      return s.total > 0
        ? `Downloading update ${s.version ?? ''}: ${Math.floor((s.done / s.total) * 100)}%`
        : `Downloading update ${s.version ?? ''}`
    case 'installing':
      return 'Installing update'
    case 'restarting':
      return 'Restarting with the update'
    case 'failed':
      return `Update failed: ${s.error ?? 'unknown error'}`
    default:
      return null
  }
}

export function useSelfUpdate(): { state: SelfUpdateState | null; apply: () => void } {
  const [state, setState] = useState<SelfUpdateState | null>(null)
  const ask = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/update/self', { signal })
      if (!res.ok) return
      setState((await res.json()) as SelfUpdateState)
    } catch {
      // No server, an old server without the route, or an abort: no private update notice.
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void ask(controller.signal)
    const timer = setTimeout(() => void ask(controller.signal), 25_000)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [ask])

  const busy = state !== null && BUSY.has(state.phase)
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => void ask(), 1000)
    return () => clearInterval(timer)
  }, [busy, ask])

  const apply = useCallback(() => {
    setState((s) => (s ? { ...s, phase: 'downloading', done: 0, total: 0, error: undefined } : s))
    void (async () => {
      try {
        const res = await fetch('/api/update/self/apply', { method: 'POST' })
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          setState((s) => (s ? { ...s, phase: 'failed', error: body.error ?? `status ${res.status}` } : s))
          return
        }
        await ask()
      } catch (e: unknown) {
        setState((s) => (s ? { ...s, phase: 'failed', error: e instanceof Error ? e.message : String(e) } : s))
      }
    })()
  }, [ask])

  return { state, apply }
}
