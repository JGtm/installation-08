// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * staticMatrices3d.test.ts — a frozen map or layer: three's per-render walk skips it and recomposes and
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

/** The objects whose prototype `updateMatrixWorld` one walk of `scene` called (`this` of each call). */
function walked(scene: THREE.Object3D, force?: boolean): THREE.Object3D[] {
  const spy = vi.spyOn(THREE.Object3D.prototype, 'updateMatrixWorld')
  try {
    scene.updateMatrixWorld(force)
    return spy.mock.contexts as THREE.Object3D[]
  } finally {
    spy.mockRestore()
  }
}

/**
 * Objects added after the freeze, the same on a frozen layer and on a plain one: a mesh under a
 * nested surface holder (`add`), a group with a moving child under a placement (`attach`, which
 * keeps its world transform), and a mesh directly under the root.
 */
function addLater(root: THREE.Object3D, surfaces: THREE.Mesh[]) {
  const material = new THREE.MeshBasicMaterial()
  const geometry = new THREE.BoxGeometry(0.5, 0.5, 0.5)
  const deep = new THREE.Mesh(geometry, material)
  deep.position.set(1, 2, 3)
  ;(surfaces[7].parent as THREE.Object3D).add(deep)
  const group = new THREE.Group()
  group.position.set(4, -1, 2)
  group.rotation.set(0.3, -0.2, 0.1)
  const child = new THREE.Mesh(geometry, material)
  child.position.set(0, 1, 0)
  group.add(child)
  ;(surfaces[40].parent as THREE.Object3D).attach(group)
  const top = new THREE.Mesh(geometry, material)
  top.position.set(-3, 0, 1)
  root.add(top)
  return { deep, group, child, top }
}

describe('freezeStatic: the walk skips the frozen nodes', () => {
  it('calls updateMatrixWorld on no frozen descendant after the freeze', () => {
    // Without the freeze, three's walk calls it on every node of the layer.
    const plain = layer()
    const plainScene = sceneOf(plain.root)
    plainScene.updateMatrixWorld()
    const inPlain = new Set(nodes(plain.root))
    expect(walked(plainScene).filter((o) => inPlain.has(o)).length).toBe(inPlain.size)

    const frozen = layer()
    const scene = sceneOf(frozen.root)
    freezeStatic(frozen.root)
    const inFrozen = new Set(nodes(frozen.root))
    expect(walked(scene).filter((o) => inFrozen.has(o))).toEqual([])
    expect(walked(scene).filter((o) => inFrozen.has(o))).toEqual([])
  })

  it('updates what is added under a frozen node later, at every walk, and only that', () => {
    const plain = layer()
    const plainScene = sceneOf(plain.root)
    plainScene.updateMatrixWorld()
    const frozen = layer()
    const scene = sceneOf(frozen.root)
    freezeStatic(frozen.root)
    scene.updateMatrixWorld()

    const want = addLater(plain.root, plain.surfaces)
    const got = addLater(frozen.root, frozen.surfaces)
    const frozenNodes = new Set(nodes(frozen.root))
    for (const o of [got.deep, got.group, got.child, got.top]) frozenNodes.delete(o)
    for (let frame = 0; frame < 3; frame++) {
      // They move each frame, like a dynamic object would.
      for (const added of [want, got]) {
        added.deep.position.x += 0.5
        added.child.rotation.y += 0.25
        added.top.scale.setScalar(1 + frame)
      }
      plainScene.updateMatrixWorld()
      const calls = walked(scene)
      expect(calls.filter((o) => frozenNodes.has(o))).toEqual([])
      expect(calls.map((o) => o.id).sort()).toEqual([scene, got.deep, got.group, got.child, got.top].map((o) => o.id).sort())
      for (const k of ['deep', 'group', 'child', 'top'] as const) {
        expect(got[k].matrixWorld.elements).toEqual(want[k].matrixWorld.elements)
      }
    }
    // Drawn where it stands (the renderer reads the same world matrix): a ray down onto the deep
    // mesh hits it exactly where it hits the plain layer's.
    const at = new THREE.Vector3().setFromMatrixPosition(want.deep.matrixWorld)
    const ray = (o: THREE.Object3D) => new THREE.Raycaster(at.clone().setY(at.y + 50), new THREE.Vector3(0, -1, 0)).intersectObject(o).map((h) => [h.distance, h.faceIndex])
    expect(ray(want.deep)).not.toEqual([])
    expect(ray(got.deep)).toEqual(ray(want.deep))
  })

  it('no longer walks an object once it leaves the frozen subtree', () => {
    const { root, surfaces } = layer()
    const scene = sceneOf(root)
    freezeStatic(root)
    const added = addLater(root, surfaces)
    scene.updateMatrixWorld()
    added.deep.removeFromParent()
    const outside = new THREE.Group()
    scene.add(outside)
    outside.add(added.top) // still walked, now by the scene's own walk, under its new parent
    const calls = walked(scene)
    expect(calls).not.toContain(added.deep)
    expect(calls.filter((o) => o === added.top)).toHaveLength(1)
    expect(added.top.matrixWorld.elements).toEqual(outside.matrixWorld.clone().multiply(added.top.matrix).elements)
  })

  it('gives every world matrix to the bit of three\'s own walk', () => {
    const plain = layer()
    const plainScene = sceneOf(plain.root)
    const frozen = layer()
    const scene = sceneOf(frozen.root)
    freezeStatic(frozen.root)
    for (const s of [plainScene, scene]) s.updateMatrixWorld()
    addLater(plain.root, plain.surfaces)
    addLater(frozen.root, frozen.surfaces)
    for (let frame = 0; frame < 2; frame++) for (const s of [plainScene, scene]) s.updateMatrixWorld()
    const want = nodes(plain.root)
    const got = nodes(frozen.root)
    expect(got.length).toBe(want.length)
    got.forEach((o, i) => expect(o.matrixWorld.elements).toEqual(want[i].matrixWorld.elements))
  })

  it('runs three\'s full walk when forced, with the same matrices', () => {
    const { root } = layer()
    const scene = sceneOf(root)
    freezeStatic(root)
    const before = nodes(root).map((o) => o.matrixWorld.clone())
    const inRoot = new Set(nodes(root))
    expect(walked(scene, true).filter((o) => inRoot.has(o)).length).toBe(inRoot.size - 1) // all but the root's own
    nodes(root).forEach((o, i) => expect(o.matrixWorld.elements).toEqual(before[i].elements))
    expect(walked(scene).filter((o) => inRoot.has(o))).toEqual([])
  })

  it('leaves rays and boxes on the frozen content unchanged', () => {
    const plain = layer()
    const plainScene = sceneOf(plain.root)
    const frozen = layer()
    const scene = sceneOf(frozen.root)
    freezeStatic(frozen.root)
    for (let frame = 0; frame < 2; frame++) for (const s of [plainScene, scene]) s.updateMatrixWorld()

    for (const precise of [false, true]) {
      const want = new THREE.Box3().setFromObject(plain.root, precise)
      const got = new THREE.Box3().setFromObject(frozen.root, precise)
      expect(got.min.toArray()).toEqual(want.min.toArray())
      expect(got.max.toArray()).toEqual(want.max.toArray())
      plain.surfaces.forEach((s, i) => {
        const a = new THREE.Box3().setFromObject(s, precise)
        const b = new THREE.Box3().setFromObject(frozen.surfaces[i], precise)
        expect([b.min.toArray(), b.max.toArray()]).toEqual([a.min.toArray(), a.max.toArray()])
      })
    }
    const wantNodes = nodes(plain.root)
    const gotNodes = nodes(frozen.root)
    const hits = (root: THREE.Object3D, all: THREE.Object3D[], origin: THREE.Vector3, direction: THREE.Vector3) =>
      new THREE.Raycaster(origin, direction).intersectObject(root, true).map((h) => ({ object: all.indexOf(h.object), distance: h.distance, point: h.point.toArray(), face: h.faceIndex }))
    let total = 0
    for (let i = 0; i < 40; i++) {
      const origin = new THREE.Vector3().setFromMatrixPosition(plain.surfaces[i * 5].matrixWorld).add(new THREE.Vector3(0.05, 30, -0.05))
      const down = new THREE.Vector3(0, -1, 0.01).normalize()
      const want = hits(plain.root, wantNodes, origin, down)
      total += want.length
      expect(hits(frozen.root, gotNodes, origin, down)).toEqual(want)
    }
    expect(total).toBeGreaterThan(40)
  })
})
