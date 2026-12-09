// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * sharedLoads3d.ts — ONE LOAD PER KEY FOR EVERY CALLER THAT ASKS WHILE IT RUNS OR SOON AFTER.
 *
 * Two loaders of the same library file (a first-person KTX2 texture, a weapon effect PNG) used to
 * fetch and decode it once each: on a repeat open of Solitude (load report mx9t8jud, 2026-12-04)
 * each of them was requested twice about 0.1 s apart. `sharedLoad` hands every caller of a key the
 * same promise.
 *
 * Lifetime: an entry is kept while its load runs and for `SHARED_LOAD_MS` after it succeeds, then
 * dropped by a timer, so the map only ever holds what the last two minutes loaded (one load's worth,
 * never a growing set across maps), and a library rebuilt meanwhile is read again by the first load
 * after the window. A failed load is dropped at once: the next caller tries again. The keyed files
 * are content-addressed (`texture-<sha256>.ktx2`) or library files that change only on a library
 * rebuild, so a result shared inside the window is never stale in a way a fresh read would fix.
 */

/** How long a settled load stays shared (ms): a whole load, as the index reads (`SHARED_INDEX_MS`). */
export const SHARED_LOAD_MS = 120_000

/**
 * sharedLoad: the load of `key` in `loads`, started with `start()` by the first caller; every
 * caller until it fails, or until `SHARED_LOAD_MS` after it succeeded, gets the same promise.
 */
export function sharedLoad<T>(loads: Map<string, Promise<T>>, key: string, start: () => Promise<T>): Promise<T> {
  const hit = loads.get(key)
  if (hit) return hit
  const promise = start()
  loads.set(key, promise)
  const drop = () => { if (loads.get(key) === promise) loads.delete(key) }
  promise.then(() => { setTimeout(drop, SHARED_LOAD_MS) }, drop)
  return promise
}
