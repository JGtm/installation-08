// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { centerOffset, groundWeaponPose, standingWeaponPose } from './groundWeaponPose3d'

describe('centerOffset', () => {
  it('moves the center of an off-origin model onto the mount point, in its own frame', () => {
    const model = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.07))
    mesh.position.set(-0.045, 0.4, 0.08)
    model.add(mesh)
    model.position.set(9, 9, 9) // the source's own placement is ignored
    const o = centerOffset(model)
    expect(o.x).toBeCloseTo(0.045)
    expect(o.y).toBeCloseTo(-0.4)
    expect(o.z).toBeCloseTo(-0.08)
  })

  it('is zero for an empty model', () => {
    expect(centerOffset(new THREE.Group()).lengthSq()).toBe(0)
  })
})

describe('groundWeaponPose', () => {
  it('places an off-center model on the ground and keeps a stable horizontal heading', () => {
    const model = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 0.4, 0.2))
    mesh.position.set(0.3, 0.5, 0.25)
    model.add(mesh)
    const pose = groundWeaponPose(model, 1.2)
    const copy = model.clone()
    copy.quaternion.copy(pose.rotation)
    copy.position.set(4, 7 + pose.lift, 8)
    copy.updateMatrixWorld(true)
    expect(new THREE.Box3().setFromObject(copy).min.y).toBeCloseTo(7)
    expect(new THREE.Vector3(1, 0, 0).applyQuaternion(pose.rotation).y).toBeCloseTo(0)
    expect(groundWeaponPose(model, 1.2).rotation.equals(pose.rotation)).toBe(true)
  })

  it('measures a model once, for a height right at any heading', () => {
    const model = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 0.4, 0.2))
    mesh.position.set(0.3, 0.5, 0.25)
    model.add(mesh)
    const clone = vi.spyOn(model, 'clone')
    for (const yaw of [0, 1.2, -2.5]) {
      const pose = groundWeaponPose(model, yaw)
      const copy = new THREE.Group().copy(model)
      copy.quaternion.copy(pose.rotation)
      copy.position.set(0, pose.lift, 0)
      copy.updateMatrixWorld(true)
      expect(new THREE.Box3().setFromObject(copy, true).min.y).toBeCloseTo(0)
    }
    expect(clone).toHaveBeenCalledTimes(1)
  })

  it('does not produce an infinite height for an empty model', () => {
    expect(groundWeaponPose(new THREE.Group(), 0).lift).toBe(0)
  })
})

describe('standingWeaponPose', () => {
  it('keeps the model upright and puts its lowest point on the floor', () => {
    // A pole whose origin (the grip) is 0.3 above its foot, like the flag's.
    const model = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.05))
    mesh.position.set(0, 0.15, 0)
    model.add(mesh)
    const pose = standingWeaponPose(model)
    expect(pose.rotation.equals(new THREE.Quaternion())).toBe(true)
    expect(pose.lift).toBeCloseTo(0.3)
  })

  it('gives no lift for an empty model', () => {
    expect(standingWeaponPose(new THREE.Group()).lift).toBe(0)
  })
})
