// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * keepSame — a value derived from the whole document keeps its previous OBJECT when its content
 * did not move, so a live update (a new `doc` at every delta, `liveDelta.ts`) does not cascade
 * through every memo keyed on it.
 *
 * Meant for small derived values (the kills, the medals, the play window): the comparison is a
 * JSON serialization of both, O(size of the value), far below what a renewed array costs its
 * consumers (the sound timeline, the HUD, the shot effects).
 */
import { useRef } from 'react'

/** keepIfSameJson — `prev` when `next` serializes the same, else `next`. */
export function keepIfSameJson<T>(prev: T | undefined, next: T): T {
  if (prev === undefined || prev === next) return next
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next
}

/** useSameContent — `next`, or the object the previous render returned when its content is the same. */
export function useSameContent<T>(next: T): T {
  const ref = useRef<T | undefined>(undefined)
  const kept = keepIfSameJson(ref.current, next)
  ref.current = kept
  return kept
}
