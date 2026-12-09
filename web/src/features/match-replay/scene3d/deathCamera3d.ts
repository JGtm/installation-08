// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * deathCamera3d.ts — THE FIRST-PERSON DEATH CAMERA: once the tracked player has no sample at the
 * frame, the eye leaves their head and, over the game's 2 s transition, settles on the game's
 * death camera (`DEATH_CAM`): third person, 1.3 u from a center 0.4 u above the floor under the body
 * (the ragdoll's pelvis, held once the body is removed), along the player's heading at their last frame alive; then the viewer orbits it freely
 * about that center until the respawn. With no known body, the eye keeps its last frame alive.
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

/** What the first-person eye follows at a frame: the player (alive), the body (dead), or nothing (dead with no body). */
export type PovSubject3d =
  | { kind: 'fp' }
  | { kind: 'corpse'; feet: THREE.Vector3; heading: number }
  | { kind: 'hold' }

/**
 * povSubject: the first-person camera's subject at a frame. Alive, the player; dead with a known
 * body, the body followed in third person at heading `heading` (last frame alive); dead with no
 * body, nothing (the eye stays where it was).
 */
export function povSubject(alive: boolean, body: THREE.Vector3 | null, heading: number): PovSubject3d {
  if (alive) return { kind: 'fp' }
  if (body) return { kind: 'corpse', feet: body, heading }
  return { kind: 'hold' }
}

/**
 * The game's death camera, the camera globals' `GlobalDeathCam` (cagg 3ad4214a, points [7] and [8]
 * of cage 6989b171; Library docs/research/death-camera.md):
 * - `deathcam_center` (1c43ec12): offset Local (0, 0, 0.4), flags 248 = ignore yaw, pitch and roll,
 *   use the bounding sphere's center, put the Z axis at the floor. The point the camera looks at:
 *   0.4 u above the floor under the body.
 * - `deathcam` (171bd1f6): offset Orbit (-1.3, 0, 0) about that center, rotation pitch -0.096 rad.
 *   The eye 1.3 u from the center, pitched down 5.5 degrees, looking at it.
 * - The "From Gameplay" transition: 2 s (Animation Time), its blend curve (curv de2fc9ea, 1D
 *   curve a090d1c6) two control points 0 -> 1 with zero tangents.
 */
export const DEATH_CAM = { centerHeight: 0.4, orbit: 1.3, pitchRad: -0.096, transitionSeconds: 2 } as const

/** The death camera's placement: the eye (camera position) and its look-at point. */
export interface DeathCameraPose {
  position: THREE.Vector3
  look: THREE.Vector3
}

/*
 * The center: the tag's point (0.4 u above the floor under the body's bounding-sphere center),
 * following the body as the ragdoll moves it (its pelvis, `Deaths3dLayer.corpseFeet`), and held
 * where the body was last drawn once the viewer removes it (Jordan's description of the game,
 * 2026-12-01). He describes it as the corpse's HEAD; the tag says 0.4 u
 * above the floor, under the body's center. Not reconciled: kept to the tag (reported).
 * After the 2 s transition the viewer's orbit turns the camera about the center (`ReplayCamera3d`
 * `orbitDead`), at the orbit distance.
 */

/**
 * deathCameraPose: the game's death camera on a body whose feet are at `feet`: the look-at point
 * 0.4 u above them, the eye 1.3 u from it, back along heading `heading` (degrees; the player's at
 * their last frame alive: which yaw the game's orbit starts from is not in the tag, INFERRED) and
 * raised by the 5.5 degree pitch. Written to `out`.
 */
export function deathCameraPose(feet: THREE.Vector3, heading: number, out: DeathCameraPose): DeathCameraPose {
  out.look.copy(feet).add(TMP_UP.set(0, DEATH_CAM.centerHeight, 0))
  const d = TMP_DIR.set(...aimDirThree(heading, (DEATH_CAM.pitchRad * 180) / Math.PI))
  out.position.copy(out.look).addScaledVector(d, -DEATH_CAM.orbit)
  return out
}

/**
 * deathCameraBlend (0..1): how far the camera has gone from the first-person eye to the death
 * camera, `seconds` after the death. The transition's curve has two control points, 0 and 1, both
 * tangents 0: a cubic Hermite, smoothstep, over the 2 s Animation Time. INFERRED: that this 1D
 * curve drives the pose blend (it is the transition's only 0 -> 1 curve; its Transform curve,
 * a small 3D path, is not applied, its frame unread).
 */
export function deathCameraBlend(seconds: number): number {
  const x = Math.min(1, Math.max(0, seconds / DEATH_CAM.transitionSeconds))
  return x * x * (3 - 2 * x)
}
const TMP_POSE = { u: 0, slide: 0, lift: 0 }
const TMP_UP = new THREE.Vector3()
const TMP_DIR = new THREE.Vector3()
