// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * filmFailureText.ts: why a film could not be turned into a replay, in words. The server names the
 * decoder's end (`cmd/infinite-theater-3d/decodechild.go` and `internal/build/build.go`); an import
 * and a fetch share these. Null when the server's reason is not one of them.
 */
const REASONS: [RegExp, string][] = [
  [/disk full/, 'The disk your matches are on is full. Free some space, then try again.'],
  [/ran out of memory/, 'This film needs more memory than Hindsight allows for one match.'],
  [/took too long/, 'Reading this film took too long and was stopped.'],
  [/film chunk missing/, 'Part of this film is missing.'],
  [/decoder (crashed|stopped unexpectedly)/, 'This film could not be read. Please report it with the match ID.'],
]

export function filmFailureText(error: string): string | null {
  return REASONS.find(([reason]) => reason.test(error))?.[1] ?? null
}
