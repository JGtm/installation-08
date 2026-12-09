// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * dropWall3d_logic.ts — THE DROP WALL AT A FRAME: how far its barrier has risen, how far it has
 * dissolved.
 *
 * THE SOURCE is the document, through the placements gate the 2D uses (`placementSpans3d`): the
 * wall PANELS' placement (`equipmentPlacements`, origin `deployed`, a panel identifier), its frame
 * `t0`, its position, the aim of its planter (`wallHeading`) and its END: the read removal of the
 * panel's life (`lifeEnd`, schema 106) or, without it, the measured median duration of the barrier
 * (`placementEndFrame`). The barrier rises at `t0` and dissolves at that end.
 *
 * WHAT THE FILM DOES NOT SAY. It writes the removal, never its cause: a wall shot down and a wall
 * that timed out end the same way in the document, and the dissolve is the same for both. No
 * damage to the wall is recorded (the document's `damages` are players'), so the panels do not
 * crack one by one: they stand whole until the end, then go together.
 *
 * The wall's shape is the game's own model (`dropWall3d`); this file gives its phase, which drives
 * the shield's transition phase, and the radius of the 2D ring drawn for a wall without a heading.
 * A function of the frame alone: seeking gives the same picture.
 */
import { WALL_RADIUS_M } from '../layers/placementWall'
import { metersToU } from './tracks3d'

/** The barrier's rise from the ground at deployment (ms). ESTIMATE; the true value is the deploy animation of the game's drop wall. */
export const WALL_RISE_MS = 250
/** The barrier's dissolve after its end (ms). ESTIMATE; the true value is the drop wall's destruction effect in the game. */
export const WALL_DISSOLVE_MS = 300
/** The arc's radius in world units: the 2D's `WALL_RADIUS_M`, a length in meters (the ring drawn for a wall without a heading). */
export const WALL_RADIUS_U = metersToU(WALL_RADIUS_M)

/** The wall at one frame. */
export interface WallPhase {
  /** Part of its height the barrier has reached, in [0, 1]. */
  rise: number
  /** Part of the barrier gone after its end, in [0, 1[ ; 0 while it stands. */
  dissolve: number
}

/**
 * wallPhaseAt — the barrier at `frame`, or null before it is deployed and once it has dissolved.
 * `end` is its last frame standing (`placementEndFrame`).
 */
export function wallPhaseAt(t0: number, end: number, frame: number, frameMs: number): WallPhase | null {
  if (frame < t0 || !(frameMs > 0)) return null
  const dissolveFrames = WALL_DISSOLVE_MS / frameMs
  if (frame >= end + dissolveFrames) return null
  const rise = Math.min(1, (frame - t0) / (WALL_RISE_MS / frameMs))
  const dissolve = frame <= end ? 0 : (frame - end) / dissolveFrames
  return { rise, dissolve }
}
