// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * staticMatrices3d.test.ts — a frozen map or layer: three's per-render walk recomposes and
 * re-multiplies none of its matrices, every surface stays at its placed transform, a hand-set
 * matrix is kept, and what is added later still follows the walk.
 */
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { freezeStatic } from './staticMatrices3d'

/** Placed objects in the layer built below, two surfaces each. */
const PLACEMENTS = 200

/**
 * A layer the way the glTF loader hands it over: one root, one node per placed object with its own
 * translation, rotation and scale, its surfaces as children (one of them nested a level down), and
 * a back-face mesh with a hand-set matrix (`backFaces3d`, `shadowProxy3d`) under the root.
 */
function layer(): { root: THREE.Group; surfaces: THREE.Mesh[]; back: THREE.Mesh } {
  const root = new THREE.Group()
  root.position.set(0.5, -2, 3)
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshBasicMaterial()
  const surfaces: THREE.Mesh[] = []
  for (let i = 0; i < PLACEMENTS; i++) {
    const node = new THREE.Object3D()
    node.position.set(i * 1.25, (i % 7) * 0.5, -i * 0.75)
    node.quaternion.setFromEuler(new THREE.Euler(i * 0.1, i * 0.37, i * -0.21))
    node.scale.set(1 + (i % 3) * 0.5, 1, 1 + (i % 5) * 0.25)
    const a = new THREE.Mesh(geometry, material)
    const holder = new THREE.Object3D()
    holder.position.set(0, 0.25, 0)
    const b = new THREE.Mesh(geometry, material)
    b.position.set(0.1, 0, -0.1)
    holder.add(b)
    node.add(a, holder)
    root.add(node)
    surfaces.push(a, b)
  }
  const back = new THREE.Mesh(geometry, material)
  back.matrixAutoUpdate = false
  back.matrix.makeTranslation(7, 8, 9)
  root.add(back)
  return { root, surfaces, back }
}

/** A scene set up as `ReplayScene3d` does: it never updates its own matrix. */
function sceneOf(root: THREE.Object3D): THREE.Scene {
  const scene = new THREE.Scene()
  scene.matrixAutoUpdate = false
  scene.add(root)
  return scene
}

/** Counts the matrix work of one render's walk (`WebGLRenderer.render` calls `scene.updateMatrixWorld()`). */
function walkCost(scene: THREE.Scene): { compose: number; multiply: number } {
  const compose = vi.spyOn(THREE.Matrix4.prototype, 'compose')
  const multiply = vi.spyOn(THREE.Matrix4.prototype, 'multiplyMatrices')
  try {
    scene.updateMatrixWorld()
    return { compose: compose.mock.calls.length, multiply: multiply.mock.calls.length }
  } finally {
    compose.mockRestore()
    multiply.mockRestore()
  }
}

/** Every object of `root`'s subtree, in traversal order. */
function nodes(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = []
  root.traverse((o) => out.push(o))
  return out
}

afterEach(() => vi.restoreAllMocks())

describe('freezeStatic', () => {
  it('leaves no matrix work to the per-render walk after the first frame', () => {
    // Before: the root's flag alone (the previous freeze). three r170 still walks into the subtree
    // and every auto-updated node recomposes and re-multiplies on every render.
    const before = layer()
    const beforeScene = sceneOf(before.root)
    before.root.updateMatrixWorld(true)
    before.root.matrixWorldAutoUpdate = false
    walkCost(beforeScene)
    const autoNodes = nodes(before.root).filter((o) => o.matrixAutoUpdate).length
    const second = walkCost(beforeScene)
    expect(second.compose).toBe(autoNodes)
    expect(second.multiply).toBe(nodes(before.root).length - 1) // all but the root (its flag skips its own)

    // After: nothing left to recompute, on the second frame or any later one.
    const after = layer()
    const afterScene = sceneOf(after.root)
    freezeStatic(after.root)
    expect(walkCost(afterScene)).toEqual({ compose: 0, multiply: 0 })
    expect(walkCost(afterScene)).toEqual({ compose: 0, multiply: 0 })
  })

  it('keeps every object at its placed transform', () => {
    const live = layer()
    sceneOf(live.root).updateMatrixWorld(true)
    const frozen = layer()
    const scene = sceneOf(frozen.root)
    freezeStatic(frozen.root)
    scene.updateMatrixWorld()
    scene.updateMatrixWorld()
    const want = nodes(live.root)
    const got = nodes(frozen.root)
    expect(got.length).toBe(want.length)
    got.forEach((o, i) => {
      expect(o.matrix.elements).toEqual(want[i].matrix.elements)
      expect(o.matrixWorld.elements).toEqual(want[i].matrixWorld.elements)
    })
    expect(frozen.surfaces.every((s) => !s.matrixAutoUpdate)).toBe(true)
  })

  it('keeps a hand-set matrix', () => {
    const { root, back } = layer()
    const scene = sceneOf(root)
    freezeStatic(root)
    scene.updateMatrixWorld()
    const want = root.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(7, 8, 9))
    expect(back.matrix.elements).toEqual(new THREE.Matrix4().makeTranslation(7, 8, 9).elements)
    expect(back.matrixWorld.elements).toEqual(want.elements)
  })

  it('lets an object added under a frozen node follow the walk', () => {
    const { root, surfaces } = layer()
    const scene = sceneOf(root)
    freezeStatic(root)
    const parent = surfaces[0].parent as THREE.Object3D
    const added = new THREE.Mesh()
    added.position.set(1, 2, 3)
    parent.add(added)
    scene.updateMatrixWorld()
    expect(added.matrixWorld.elements).toEqual(parent.matrixWorld.clone().multiply(added.matrix).elements)
    added.position.set(-4, 0, 1)
    scene.updateMatrixWorld()
    expect(added.matrixWorld.elements).toEqual(parent.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(-4, 0, 1)).elements)
  })

  it('posed again (a session-cached model), gives the same matrices and freezes what was added since', () => {
    const { root, surfaces } = layer()
    let scene = sceneOf(root)
    freezeStatic(root)
    const first = nodes(root).map((o) => o.matrixWorld.clone())
    scene.remove(root)
    scene = sceneOf(root)
    const batch = new THREE.Mesh()
    batch.position.copy(surfaces[0].position)
    surfaces[0].parent?.add(batch)
    freezeStatic(root)
    expect(walkCost(scene)).toEqual({ compose: 0, multiply: 0 })
    const again = nodes(root).filter((o) => o !== batch)
    again.forEach((o, i) => expect(o.matrixWorld.elements).toEqual(first[i].elements))
    expect(batch.matrixAutoUpdate).toBe(false)
    expect(batch.matrixWorld.elements).toEqual(surfaces[0].matrixWorld.elements)
  })
})
