// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * useSelfUpdate — the in-place update channel's state (`GET /api/update/self`,
 * cmd/infinite-theater-3d/self_update.go) and the words the update line and its dialog show for
 * it. A build without a channel answers enabled false and the update goes through the release
 * page. The hook that asks the server is `useUpdates`.
 */

export interface SelfUpdateState {
  enabled: boolean
  /** The channel has answered at least once since the app started. */
  checked?: boolean
  available: boolean
  /** The running version. */
  current?: string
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
