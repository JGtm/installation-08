// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * groundWeaponPlace.ts — WHERE a ground weapon is at a frame, along its recorded motion.
 *
 * A ground weapon that moves (knocked off its pad by a blast, dropped, thrown) carries its motion
 * from its first move to its rest (`path`, schema 145, decoded once in `replayNormalize.ts`). Its
 * `x`/`y`/`z` stay the RESTING place. This module answers the place at a frame:
 *   - before the path's first sample: that first sample (where it spawned or stood before the move);
 *   - during: straight between the two samples around the frame, the same search and step as a
 *     projectile's head (`flightSegmentAt`, `flights3d.flightPointAt`);
 *   - at or past the last sample, or without a path: the resting place.
 *
 * POSITION ONLY. The published flight carries positions and no orientation, so the weapon keeps its
 * resting orientation while it travels; no tumble is invented.
 *
 * PURE and allocation-free when given `out`: the 3D layer and the pickup prompt call it per frame.
 */
import type { ReplayGroundWeaponReady } from '@/lib/replay/replayNormalize'

import { flightSegmentAt } from './flightSegment'

/** A ground weapon's place in game axes; `z` undefined when the resting place has no height and the frame is not on the path. */
export interface GroundWeaponPlace {
  x: number
  y: number
  z: number | undefined
}

/** groundWeaponMovingAt: true while `frame` is strictly inside the weapon's recorded motion. */
export function groundWeaponMovingAt(item: Pick<ReplayGroundWeaponReady, 'path'>, frame: number): boolean {
  const t = item.path?.t
  return !!t && t.length >= 2 && frame > t[0] && frame < t[t.length - 1]
}

/** groundWeaponPlaceAt: the weapon's place at `frame` (see the module header), written to `out`. */
export function groundWeaponPlaceAt(
  item: Pick<ReplayGroundWeaponReady, 'x' | 'y' | 'z' | 'path'>,
  frame: number,
  out: GroundWeaponPlace = { x: 0, y: 0, z: undefined },
): GroundWeaponPlace {
  const path = item.path
  const last = path ? path.t.length - 1 : -1
  if (!path || last < 1 || frame >= path.t[last]) {
    out.x = item.x
    out.y = item.y
    out.z = item.z
    return out
  }
  const { i, u } = flightSegmentAt(path.t, frame)
  if (u === 0) {
    out.x = path.x[i]
    out.y = path.y[i]
    out.z = path.z[i]
    return out
  }
  out.x = path.x[i] + (path.x[i + 1] - path.x[i]) * u
  out.y = path.y[i] + (path.y[i + 1] - path.y[i]) * u
  out.z = path.z[i] + (path.z[i + 1] - path.z[i]) * u
  return out
}
