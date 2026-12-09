// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * docChange — what changed between two documents, per top-level array, for the page's builders
 * that extend their result in place instead of rebuilding it.
 *
 * With no change record the answer is read from element identity (a pointer compare per
 * element: an ordinary document, where every element is new, answers "all of them").
 */

/** What one array did between two documents. */
export interface ArrayChange {
  /** Indexes below the old length whose element was replaced (ascending). */
  replaced: number[]
  /** The first appended index: elements from here to the new length are new (= new length when none). */
  appendedFrom: number
  /** The array's length before the change (a truncation shows as a new length below it). */
  lengthBefore: number
}

/** What a document change did: the frame count before it and each array's change. */
export interface DocChange {
  frameCountBefore: number
  arrays: Record<string, ArrayChange>
}

/** The replaced indexes (below the previous length) and the first appended index. */
export interface ChangedIndexes {
  replaced: number[]
  appendedFrom: number
}

/**
 * changedIndexes — what `next` changed against `prev`, or null when it shrank (a truncation
 * moves no index the caller can patch: rebuild whole).
 */
export function changedIndexes<T>(
  prev: readonly T[],
  next: readonly T[],
  change: ArrayChange | undefined,
): ChangedIndexes | null {
  if (next.length < prev.length) return null
  if (prev === next) return { replaced: [], appendedFrom: next.length }
  if (change && change.lengthBefore === prev.length && change.appendedFrom >= prev.length) {
    return { replaced: change.replaced.filter((i) => i < prev.length), appendedFrom: prev.length }
  }
  const replaced: number[] = []
  for (let i = 0; i < prev.length; i++) if (prev[i] !== next[i]) replaced.push(i)
  return { replaced, appendedFrom: prev.length }
}

/** touchedCount — how many elements a change touched (replaced plus appended). */
export function touchedCount(c: ChangedIndexes, nextLength: number): number {
  return c.replaced.length + (nextLength - c.appendedFrom)
}
