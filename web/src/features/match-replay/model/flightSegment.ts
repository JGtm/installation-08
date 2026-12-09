// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * flightSegment.ts — WHERE ALONG A RECORDED MOTION a frame falls: the one search a projectile's
 * head (`flights3d.flightPointAt`) and a moving ground weapon (`groundWeaponPlace.ts`) share, so
 * both move the same way between the samples the film recorded.
 */

/**
 * flightSegmentAt: the index `i` of the sample the motion left last at `frame` (`at[i] <= frame`),
 * and the fraction `u` toward `i + 1`. Before the first sample `{ 0, 0 }`, at or past the last
 * `{ last, 0 }`. `at` is ascending frames (fractional allowed); a binary search, no allocation
 * beyond the returned pair.
 */
export function flightSegmentAt(at: readonly number[], frame: number): { i: number; u: number } {
  let lo = 0
  let hi = at.length - 1
  if (frame <= at[0]) return { i: 0, u: 0 }
  if (frame >= at[hi]) return { i: hi, u: 0 }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (at[mid] <= frame) lo = mid
    else hi = mid
  }
  const span = at[lo + 1] - at[lo]
  return { i: lo, u: span > 0 ? (frame - at[lo]) / span : 0 }
}
