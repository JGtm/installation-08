// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * pathCheck — THE SCRIPT'S PATH AGAINST THE MAP (docs/design/camera-scripts-audit.md, B3 and plan
 * item 4). Between its keys a script's spline is never checked against the map, so an untuned shot
 * can pass through a building with every key in open air. This samples the shot every
 * PATH_CHECK_STEP_MS through the one evaluator the preview and export use, and tests each sample's
 * sight from the camera to its look point with the export sidecar's own test (`sightBlockOf`,
 * cast both ways, so a camera inside a wall is caught by the wall's front face seen from the
 * subject). A key row then says where the move after it is blocked.
 *
 * Pure: the cast and the subjects are injected (the scene's `withSightCast`, the scene's script
 * subjects), so it is tested without a map.
 */
import { evaluateCameraScript, scriptClockOf, type CameraScript, type ScriptSubjects } from '../scene3d/cameraScript3d'
import { sightBlockOf, type SightCast, type SightVec3 } from '../scene3d/cameraSight3d'

/** The path is sampled this often (script ms). */
export const PATH_CHECK_STEP_MS = 100
/** A shot longer than this is sampled no finer than this many times in all (the check runs after each edit). */
export const PATH_CHECK_MAX_SAMPLES = 600
/** Map geometry nearer to the camera than this (world units) is not counted: the view's own near clip. */
export const PATH_CHECK_NEAR_U = 0.05

/** The move after one key that is blocked: where it starts (script ms) and the share of its samples blocked. */
export interface BlockedMove {
  fromMs: number
  toMs: number
  share: number
}

/** Game coordinates (z up) from three.js ones (`toThree` is [x, z, -y]). */
function gameOf(v: readonly [number, number, number]): SightVec3 {
  return [v[0], -v[2], v[1]]
}

/**
 * blockedMoves: for each key i, the move from key i to key i + 1 when some of its samples see the
 * map between the camera and its look point (null otherwise, and for the last key and a move that
 * ends in a cut, which jumps instead of traveling). A cutaway (`near`) is honored: what it cuts away
 * does not block.
 */
export function blockedMoves(script: CameraScript, subjects: ScriptSubjects, cast: SightCast, baseGameFov = 100): (BlockedMove | null)[] {
  const keys = script.keys
  const out: (BlockedMove | null)[] = keys.map(() => null)
  if (keys.length < 2) return out
  const { startMs, lengthMs } = scriptClockOf(script)
  const step = Math.max(PATH_CHECK_STEP_MS, (lengthMs - startMs) / PATH_CHECK_MAX_SAMPLES)
  for (let i = 0; i + 1 < keys.length; i++) {
    if (keys[i + 1].ease === 'cut') continue
    const t0 = keys[i].t
    const t1 = keys[i + 1].t
    let samples = 0
    let blocked = 0
    let first = Infinity
    let last = -Infinity
    for (let s = t0; s < t1; s += step) {
      const pose = evaluateCameraScript(script, s, subjects, baseGameFov)
      if (pose === null) continue
      samples++
      const cam = gameOf(pose.position)
      const target = gameOf(pose.target)
      const d = Math.hypot(target[0] - cam[0], target[1] - cam[1], target[2] - cam[2])
      if (d < 1e-6) continue
      const forward: SightVec3 = [(target[0] - cam[0]) / d, (target[1] - cam[1]) / d, (target[2] - cam[2]) / d]
      if (sightBlockOf(cam, target, pose.near ?? PATH_CHECK_NEAR_U, forward, cast) !== null) {
        blocked++
        first = Math.min(first, s)
        last = Math.max(last, s)
      }
    }
    if (blocked > 0) out[i] = { fromMs: first, toMs: Math.min(t1, last + step), share: blocked / samples }
  }
  return out
}
