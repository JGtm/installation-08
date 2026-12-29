// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * freshPageRetry3d.ts — a map load that fails or loses textures after earlier matches in the same
 * page is tried once more on a fresh page.
 *
 * Memory held across opens grows the page: on 0.2.0-rc.7 the JS heap after each open read 6.1,
 * 7.2, 8.1 and 8.8 GB (Live Fire, Recharge, Aquarius twice; load reports mxfgn97i to mxfhc6uo),
 * and the fifth open (Live Fire High) failed with a texture resolving null at 13.2 GB, twice, while
 * the same open on a fresh page loaded at 5.8 GB (mxfhilp6-swvfj8). The page's route is in the URL
 * (`#/matches/<id>`), so a reload reopens the same match with the page's memory released.
 *
 * Once per map: the retry is marked in sessionStorage, so a map that also fails on a fresh page
 * fails there with its error, never in a reload loop. The first load of a page is never retried
 * (it is already fresh).
 */

const FLAG = 'it3d:fresh-page-retry'

let loadsThisPage = 0

/** notePageLoad: counts a 3D map load on this page; returns its number (1 for the first). */
export function notePageLoad(): number {
  return ++loadsThisPage
}

/**
 * retryOnFreshPage reloads the page to load `key` (the map's served path) again, when this is not
 * the page's first load and `key` was not already retried. True when the reload was started (the
 * caller stops its load), false when the caller should go on (report the failure, draw without).
 */
export function retryOnFreshPage(key: string, why: string, reload: () => void = () => window.location.reload()): boolean {
  if (loadsThisPage <= 1) return false
  try {
    if (sessionStorage.getItem(FLAG) === key) return false
    sessionStorage.setItem(FLAG, key)
  } catch {
    // Without storage there is no loop guard: never reload.
    return false
  }
  console.warn(`3D replay: ${why}; loading this match again on a fresh page`)
  reload()
  return true
}

/** clearFreshRetry: `key` loaded whole; a later failure of it may be retried again. */
export function clearFreshRetry(key: string): void {
  try {
    if (sessionStorage.getItem(FLAG) === key) sessionStorage.removeItem(FLAG)
  } catch {
    // Nothing to clear.
  }
}

/**
 * freshRetryOf follows one load of map `key`: `failed` tries it on a fresh page (`retryOnFreshPage`),
 * and `ready` after a load with nothing failed gives the map its retry back (`clearFreshRetry`).
 */
export function freshRetryOf(key: string, reload?: () => void): { failed: (why: string) => boolean; ready: () => void } {
  let whole = true
  return {
    failed: (why) => {
      whole = false
      return retryOnFreshPage(key, why, reload)
    },
    ready: () => { if (whole) clearFreshRetry(key) },
  }
}

/** Test seam: forget this page's loads. */
export function resetPageLoadsForTests(): void {
  loadsThisPage = 0
}
