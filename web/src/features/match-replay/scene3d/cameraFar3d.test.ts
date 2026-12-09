// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { CAMERA_FAR_MIN, drawnBox, farPlaneFor } from './cameraFar3d'

/** A mesh whose geometry carries the bounds a glTF accessor gives, and no more. */
function bounded(min: [number, number, number], max: [number, number, number]): THREE.Mesh {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1, 2, 0, 0], 3))
  g.boundingBox = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max))
  return new THREE.Mesh(g)
}

describe('drawnBox', () => {
  it('reads the bounds the loader set, hidden meshes and moved nodes included', () => {
    const root = new THREE.Group()
    const arena = bounded([-50, -15, -80], [50, 40, 20])
    const mountain = bounded([-850, -60, -5165], [4032, 1206, 2459])
    mountain.visible = false // batched: hidden, drawn by its batch
    const moved = new THREE.Group()
    moved.position.set(100, 0, 0)
    moved.add(bounded([0, 0, 0], [1, 1, 1]))
    root.add(arena, mountain, moved)
    root.updateMatrixWorld(true)
    const box = drawnBox([root])
    expect(box.min.toArray()).toEqual([-850, -60, -5165])
    expect(box.max.toArray()).toEqual([4032, 1206, 2459])
  })

  it('never measures a geometry without bounds', () => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([9999, 0, 0, 0, 0, 0, 0, 1, 0], 3))
    const root = new THREE.Group().add(new THREE.Mesh(g), bounded([-1, -1, -1], [1, 1, 1]))
    root.updateMatrixWorld(true)
    expect(drawnBox([root]).max.x).toBe(1)
    expect(g.boundingBox).toBeNull()
  })
})

describe('farPlaneFor', () => {
  it('holds Live Fire\'s mountain from anywhere in the play area', () => {
    // decor_33's extent (live read, 2026-12-01) seen from the yard; the old plane stopped at 700.
    const box = new THREE.Box3(new THREE.Vector3(-850, -60, -5165), new THREE.Vector3(4032, 1206, 2459))
    const center = new THREE.Vector3(9, 5, -30)
    const far = farPlaneFor(box, center, 40)
    const corner = new THREE.Vector3(4032, 1206, -5165)
    expect(far).toBeGreaterThanOrEqual(corner.distanceTo(center) + 40)
    expect(far).toBeLessThan(corner.distanceTo(center) + 42)
  })

  it('never goes below the old plane', () => {
    const box = new THREE.Box3(new THREE.Vector3(-50, -15, -80), new THREE.Vector3(50, 40, 20))
    expect(farPlaneFor(box, new THREE.Vector3(0, 0, -30), 40)).toBe(CAMERA_FAR_MIN)
    expect(farPlaneFor(new THREE.Box3(), new THREE.Vector3(), 40)).toBe(CAMERA_FAR_MIN)
  })
})
