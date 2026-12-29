// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * deathCamera3d.ts — THE DEATH CAMERA of multiplayer, the game's own script (`global_deathcam.lua`, in
 * every mode file; Library docs/research/multiplayer-death-camera.md), which films run too. Read from
 * the script and its camera points (cage 6989b171), not timed against a recording.
 *
 * From first person it cuts to just behind the head, facing the killer, and pulls back to the resting
 * view in 1 s. From third person it goes from the camera's place to a resting view farther out in
 * 1.75 s. After a suicide or a betrayal it then closes in on the head over 5 s. The viewer may turn the
 * resting view, which takes it to a free orbit. With no known body, the eye keeps its last frame alive
 * (`ReplayCamera3d.placeDead`).
 */
import * as THREE from 'three'

import { aimDirThree } from './tracks3d'
import { fallPlacement, fallPose } from './fall3d'
import type { Corpse } from './corpses3d'
import type { RagdollBake } from './ragdollBake3d'

/**
 * bodyPosition: the ragdoll's feet at `t` seconds since death, written to `out`. Baked: the body
 * is at rest, at the bake's spot; otherwise: the game's fall (`fallPlacement`).
 */
export function bodyPosition(fall: Corpse, t: number, bake: RagdollBake | null, out: THREE.Vector3): THREE.Vector3 {
  if (bake) return out.copy(bake.feet)
  const pose = fallPose(t, fall.kind, TMP_POSE)
  fallPlacement(fall.at, fall.dir, pose, out)
  return out
}

/**
 * The script's points (Orbit offsets: behind a center, along the view), times and tilt limits, by its
 * names. A point's own pitch adds to the direction the script sets.
 * - `deathcam_center`: 0.4 u above the floor under the body, the center of the resting views.
 * - `deathcam`: 1.3 u back, pitched 0.096 rad (5.5 degrees) down. `deathcam_from_third`: 2 u, the same.
 * - `deathcam_start`: 0.125 u behind the head marker (`center_head`), the first frame.
 * - `deathcam_start_splatter`: 1.3 u back and 0.2 u up from `deathcam_center`, 10 degrees down, the
 *   first frame when run over.
 * - `deathcam_sad`: 0.6 u behind the head marker, after a suicide or a betrayal.
 * - `turnedOrbit`: the script's orbitCameraDeadBodyDistance. INFERRED from the call that takes it
 *   (Cage_TransformSetPositionPointOffset): it replaces the resting view's distance.
 * Tilt limits (degrees, down then up): the script's orientation limits. INFERRED: their sign (the close-up's
 * -20 to -75 looks down on the body), and that they bound the direction before the point's own pitch.
 */
export const DEATH_CAM = {
  centerHeight: 0.4,
  orbit: 1.3,
  thirdOrbit: 2,
  pitchRad: -0.096,
  startBehindHead: 0.125,
  splatter: { orbit: 1.3, rise: 0.2, pitchDeg: -10 },
  closeUpOrbit: 0.6,
  turnedOrbit: 1.75,
  transitionSeconds: 1,
  thirdTransitionSeconds: 1.75,
  closeUpSeconds: 5,
  turnSeconds: 1,
  tilt: [-75, 45],
  startTilt: [-45, 10],
  closeUpTilt: [-75, -20],
} as const

/** Below this (u), killer and victim overlap: no direction can be read between them. */
const MIN_APART = 0.05

/** A direction to look along: heading and pitch, degrees (`aimDirThree`). */
export interface ViewAngles {
  h: number
  p: number
}

/** A camera looking along (h, p) at `center`, `dist` u behind it. */
export interface DeathView extends ViewAngles {
  center: THREE.Vector3
  dist: number
}

/** What the script asks about a death (`Deaths3dLayer.corpseDeath`). */
export interface DeathCause {
  /** From the victim to the killer (three axes); null when the killer or their position is not known, or is the victim. */
  toKiller: THREE.Vector3 | null
  /** Run over. */
  splattered: boolean
  /** A suicide or a betrayal (a killer of the victim's own team). */
  own: boolean
}

/** anglesOf: the heading and pitch (degrees) of a direction in three axes, the inverse of `aimDirThree`. */
export function anglesOf(dir: THREE.Vector3): ViewAngles {
  return { h: Math.atan2(-dir.z, dir.x) * DEG, p: Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) * DEG }
}

/** viewPosition: where the camera of `view` stands, written to `out`. */
export function viewPosition(view: DeathView, out: THREE.Vector3): THREE.Vector3 {
  const [x, y, z] = aimDirThree(view.h, view.p)
  return out.set(view.center.x - x * view.dist, view.center.y - y * view.dist, view.center.z - z * view.dist)
}

/**
 * deathAim: the direction the script gives the camera (`GetOutofHelmetRotation`), at the first frame
 * and again for the resting view: from the victim to the killer; the victim's own aim `aim` without a
 * killer; the same, level, when run over.
 */
export function deathAim(cause: DeathCause | null, aim: ViewAngles): ViewAngles {
  if (cause?.splattered) return { h: aim.h, p: 0 }
  const to = cause?.toKiller
  return to && to.length() >= MIN_APART ? anglesOf(to) : { h: aim.h, p: aim.p }
}

/** restingView: the script's resting view on a body whose center is `center`, along `aim`; farther out from third person. */
export function restingView(center: THREE.Vector3, aim: ViewAngles, third: boolean): DeathView {
  return { center, h: aim.h, p: tilted(aim.p, DEATH_CAM.tilt) + DEATH_CAM.pitchRad * DEG, dist: third ? DEATH_CAM.thirdOrbit : DEATH_CAM.orbit }
}

/** startingView: the first frame from first person: just behind the head at `head`, or behind the body when run over. */
export function startingView(cause: DeathCause | null, aim: ViewAngles, center: THREE.Vector3, head: THREE.Vector3): DeathView {
  if (!cause?.splattered) return { center: head, h: aim.h, p: tilted(aim.p, DEATH_CAM.startTilt), dist: DEATH_CAM.startBehindHead }
  const { orbit, rise, pitchDeg } = DEATH_CAM.splatter
  // The offset turns with the point's pitch: its rise is along the view's own up.
  const up = new THREE.Vector3(...aimDirThree(aim.h, pitchDeg + 90))
  return { center: center.clone().addScaledVector(up, rise), h: aim.h, p: pitchDeg, dist: orbit }
}

/** closeUpView: the view a suicide or a betrayal closes in on, INFERRED to keep the resting view's heading (the script sets none). */
export function closeUpView(rest: DeathView, head: THREE.Vector3): DeathView {
  return { center: head, h: rest.h, p: tilted(rest.p, DEATH_CAM.closeUpTilt), dist: DEATH_CAM.closeUpOrbit }
}

/** turnedView: the free orbit the viewer's turn leads to, `seconds` after it began on `from`, looking along `look`. */
export function turnedView(from: DeathView, center: THREE.Vector3, look: ViewAngles, seconds: number): DeathView {
  const k = easeInOutQuad(seconds / DEATH_CAM.turnSeconds)
  return {
    center: from.center.clone().lerp(center, k),
    h: look.h,
    p: tilted(look.p, DEATH_CAM.tilt),
    dist: from.dist + (DEATH_CAM.turnedOrbit - from.dist) * k,
  }
}

/** mixViews: the view `k` (0..1) of the way from `a` to `b`, its heading by the short way round. */
export function mixViews(a: DeathView, b: DeathView, k: number): DeathView {
  const turn = ((((b.h - a.h) % 360) + 540) % 360) - 180
  return {
    center: a.center.clone().lerp(b.center, k),
    h: a.h + turn * k,
    p: a.p + (b.p - a.p) * k,
    dist: a.dist + (b.dist - a.dist) * k,
  }
}

/** easeInOutQuad, easeOutQuad: the game's built-in curves of those names, `x` held to 0..1. */
export function easeInOutQuad(x: number): number {
  const u = Math.min(1, Math.max(0, x))
  return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u)
}
export function easeOutQuad(x: number): number {
  const u = Math.min(1, Math.max(0, x))
  return u * (2 - u)
}

function tilted(p: number, [down, up]: readonly [number, number]): number {
  return Math.min(up, Math.max(down, p))
}

const DEG = 180 / Math.PI
const TMP_POSE = { u: 0, slide: 0, lift: 0 }
