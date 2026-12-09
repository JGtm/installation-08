// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * cameraFar3d.ts — THE VIEW'S FAR PLANE REACHES EVERYTHING THE MAP DRAWS.
 *
 * The view's camera had a fixed far plane of 700 u. Live Fire keeps a mountain past it: the decor
 * surface decor_33 (material mat_331633df, 39,402 vertices) spans 343 to 5,328 u from the yard, so
 * the plane cut it at a view depth of 700. The cut is planar (depth along the view axis), so the
 * hill's top was a flat line that rose as the player came closer or turned it toward the edge of the
 * view (Jordan, film deb8c6b1, 40 to 43 s). The game draws its vista out to thousands of units (the
 * vista structure's instances fade after 8,143 to 39,940 wu, infinite-library
 * livefire-wall-sharpness.md), so the far plane now covers whatever the map exports.
 *
 * Raising the far plane costs no depth precision: with a standard depth buffer the step at view
 * depth d is about d^2 / (near x 2^24), set by the near plane alone once far >> near.
 */
import * as THREE from 'three'

import { farthestCorner } from './lighting'

/**
 * The far plane before a map is posed, and its floor: the old sky box (ciel3d, 400 u) and the
 * painted dome (skyDome3d, 300 u) are drawn inside it.
 */
export const CAMERA_FAR_MIN = 700

const scratch = new THREE.Box3()
const sphereBox = new THREE.Box3()

/**
 * drawnBox: the world box of every mesh under `roots`, hidden ones included (a batched surface is
 * hidden and drawn by its batch), from the bounds the loader already set (glTF accessor min/max).
 * A geometry without bounds is skipped, never measured: a map surface's bounds would scan its
 * whole shared vertex buffer (Live Fire's structure buffer holds 14 M vertices, shared by 1,930
 * surfaces). Matrices must be current (`updateMatrixWorld`).
 */
export function drawnBox(roots: readonly THREE.Object3D[], out = new THREE.Box3()): THREE.Box3 {
  out.makeEmpty()
  for (const root of roots) {
    root.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
      if (!(o as THREE.Mesh).isMesh || !g) return
      if (g.boundingBox) {
        if (g.boundingBox.isEmpty()) return
        out.union(scratch.copy(g.boundingBox).applyMatrix4(o.matrixWorld))
      } else if (g.boundingSphere && g.boundingSphere.radius >= 0) {
        g.boundingSphere.getBoundingBox(sphereBox)
        out.union(sphereBox.applyMatrix4(o.matrixWorld))
      }
    })
  }
  return out
}

/**
 * farPlaneFor: a far plane that holds `box` seen from anywhere within `playReach` of `center` (the
 * play area: its center and half diagonal), never below CAMERA_FAR_MIN.
 */
export function farPlaneFor(box: THREE.Box3, center: THREE.Vector3, playReach: number): number {
  const reach = farthestCorner(box, center) + Math.max(0, playReach)
  return Number.isFinite(reach) ? Math.max(CAMERA_FAR_MIN, Math.ceil(reach)) : CAMERA_FAR_MIN
}
