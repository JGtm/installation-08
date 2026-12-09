// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * matchStorageModel.ts — the Match storage panel's wording and numbers, kept pure for tests.
 */
import type { MatchStoreState, MoveProgress, OriginalsHeld, PickedFolder } from '../lib/api/matchStore'

/** Bytes as the panel shows them: 1 decimal from KB up (1,024 steps, as Windows Explorer). */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 1024) return `${Math.max(0, Math.round(n || 0))} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(1)} ${units[i]}`
}

/** Where the folder came from, in one line. */
export function sourceLine(s: MatchStoreState): string {
  switch (s.source) {
    case 'flag':
      return 'Set by the --matches option when the app was started, so it cannot be changed here.'
    case 'env':
      return `Set by the ${s.fixedBy ?? 'IT3D_MATCHES_DIR'} environment variable, so it cannot be changed here.`
    case 'setting':
      return 'Chosen in Match storage.'
    default:
      return 'The default folder, inside the app data folder.'
  }
}

/** The count and size line ("1,234 matches, 56.7 GB"), or null while unknown. */
export function contentsLine(s: MatchStoreState): string | null {
  if (s.matches === undefined || s.bytes === undefined) return null
  return `${s.matches.toLocaleString('en-US')} match${s.matches === 1 ? '' : 'es'}, ${formatBytes(s.bytes)}`
}

/** The held-originals line: what an earlier move kept in the old store until removed. */
export function originalsHeldLine(h: OriginalsHeld): string {
  return `The original copies of ${h.matches.toLocaleString('en-US')} match${h.matches === 1 ? '' : 'es'} (${formatBytes(h.bytes)}) are still in ${h.dir}. Remove them once you have checked the new folder.`
}

/** The finished move's note on its originals: kept in the old store until removed. */
export function originalsKeptNote(p: MoveProgress): string {
  const n = p.heldMatches ?? 0
  if (n === 0) return ''
  return `The originals (${formatBytes(p.heldBytes ?? 0)}) are kept in the old folder until you remove them.`
}

/** The move's progress line: matches done, then bytes copied and bytes checked (every copy is
 * read back and compared before its original is set aside). */
export function moveLabel(p: MoveProgress): string {
  const total = formatBytes(p.bytesTotal)
  return `Moved ${p.done.toLocaleString('en-US')} of ${p.total.toLocaleString('en-US')} matches (copied ${formatBytes(p.bytesDone)}, checked ${formatBytes(p.bytesVerified ?? 0)} of ${total})`
}

/** The move's bar fraction, by bytes (a match's size varies a lot; copying and checking each
 * count half), else by matches. */
export function moveFraction(p: MoveProgress): number | null {
  if (p.bytesTotal > 0) return Math.min(1, (p.bytesDone + (p.bytesVerified ?? 0)) / (2 * p.bytesTotal))
  if (p.total > 0) return Math.min(1, p.done / p.total)
  return null
}

/** What the panel offers for a picked folder. */
export type PickOffer =
  | { kind: 'use'; text: string }
  | { kind: 'move-or-empty'; text: string }
  | { kind: 'resume'; text: string }
  | { kind: 'refused'; text: string }

export function pickOffer(p: PickedFolder, currentMatches: number | undefined, currentAvailable: boolean): PickOffer {
  switch (p.kind) {
    case 'store':
      if (p.resume && currentAvailable) {
        return { kind: 'resume', text: `This is where the stopped move was going. It holds ${p.matches.toLocaleString('en-US')} matches.` }
      }
      return { kind: 'use', text: `This folder already holds ${p.matches.toLocaleString('en-US')} match${p.matches === 1 ? '' : 'es'}. Use it as the match folder?` }
    case 'empty':
      if (!currentAvailable || !currentMatches) {
        return { kind: 'use', text: 'This folder is empty. Start the match store here?' }
      }
      return {
        kind: 'move-or-empty',
        text: `This folder is empty. Move your ${currentMatches.toLocaleString('en-US')} match${currentMatches === 1 ? '' : 'es'} here, or start an empty store here and leave them where they are?`,
      }
    case 'current':
      return { kind: 'refused', text: 'That is the folder the app uses now.' }
    case 'nested':
      return { kind: 'refused', text: 'That folder is inside the current match folder, or holds it. Choose a folder elsewhere.' }
    default:
      return { kind: 'refused', text: 'That folder has other files in it. Choose an empty folder or an existing match folder.' }
  }
}
