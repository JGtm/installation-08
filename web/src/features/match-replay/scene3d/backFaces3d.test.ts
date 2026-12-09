// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * backFaces3d.test.ts — the structure's back side: one back mesh per vertex attribute and
 * transform, reusing the surfaces' vertices and indices, drawn back-facing, pushed back in
 * depth, with no shadow, ray, or label, and released with its shared material exactly once.
 */
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { BACK_FACE_NAME, BACK_FACE_TINT, buildBackFaces } from './backFaces3d'
import { surfaceFamily } from './surfaceProbe3d'

/** Two horizontal squares (y = 0 and y = 1) in the same vertex buffer. */
const POSITIONS = new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, -1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1])

function surface(position: THREE.BufferAttribute, index: number[], material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', position)
  geometry.setIndex(index)
  return new THREE.Mesh(geometry, material)
}

function front(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ side: THREE.FrontSide })
}

function backsOf(root: THREE.Object3D): THREE.Mesh[] {
  return root.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.name === BACK_FACE_NAME)
}

const noTighten = () => {}

describe('buildBackFaces', () => {
  it('a structure surface gets its back face: same vertices and indices, back-facing, pushed back, with no shadow or ray', () => {
    const root = new THREE.Group()
    const node = new THREE.Group()
    node.position.set(3, 2, -1)
    root.add(node)
    const position = new THREE.BufferAttribute(POSITIONS, 3)
    const slab = surface(position, [4, 6, 5, 4, 7, 6], front())
    node.add(slab)
    const backs = buildBackFaces(root, [slab], noTighten)

    expect(backs.covered).toBe(1)
    expect(backsOf(root)).toEqual(backs.meshes)
    expect(backs.meshes).toHaveLength(1)
    const back = backs.meshes[0]
    expect(back.geometry.getAttribute('position')).toBe(position)
    expect(Array.from(back.geometry.index?.array ?? [])).toEqual([4, 6, 5, 4, 7, 6])
    const m = back.material as THREE.MeshBasicMaterial
    expect(m).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(m.side).toBe(THREE.BackSide)
    expect(m.polygonOffset).toBe(true)
    expect(m.polygonOffsetFactor).toBeGreaterThan(0)
    expect(m.polygonOffsetUnits).toBeGreaterThan(0)
    expect(m.fog).toBe(true)
    expect(m.color.getHex(THREE.LinearSRGBColorSpace)).toBe(BACK_FACE_TINT)
    expect(back.castShadow).toBe(false)
    expect(back.receiveShadow).toBe(false)
    // Other passes exclude it: team outline, surface label (inspector, ragdolls), rays.
    expect(back.userData.noOutline).toBe(true)
    expect(surfaceFamily(back)).toBeNull()
    root.updateMatrixWorld(true)
    expect(back.matrixWorld.equals(slab.matrixWorld)).toBe(true)
    const ray = new THREE.Raycaster(new THREE.Vector3(3.5, 5, -1.5), new THREE.Vector3(0, -1, 0))
    expect(ray.intersectObject(back)).toHaveLength(0)
    expect(ray.intersectObject(slab)).toHaveLength(1)
    backs.dispose()
  })

  it('surfaces with the same buffer and the same transform share one mesh, others get their own', () => {
    const root = new THREE.Group()
    const position = new THREE.BufferAttribute(POSITIONS, 3)
    const other = new THREE.BufferAttribute(POSITIONS.slice(), 3)
    const floor = surface(position, [0, 2, 1, 0, 3, 2], front())
    const ceiling = surface(position, [4, 6, 5, 4, 7, 6], front())
    const apart = surface(other, [0, 2, 1], front())
    root.add(floor, ceiling, apart)
    const backs = buildBackFaces(root, [floor, ceiling, apart], noTighten)

    expect(backs.covered).toBe(3)
    expect(backs.meshes).toHaveLength(2)
    const shared = backs.meshes.find((b) => b.geometry.getAttribute('position') === position)
    expect(Array.from(shared?.geometry.index?.array ?? [])).toEqual([0, 2, 1, 0, 3, 2, 4, 6, 5, 4, 7, 6])
    expect(backs.meshes[0].material).toBe(backs.meshes[1].material)
    backs.dispose()
  })

  it('a geometry placed in several spots (shared by copies of a mesh) gets one back geometry, each copy its own transform', () => {
    const root = new THREE.Group()
    const position = new THREE.BufferAttribute(POSITIONS, 3)
    const slab = surface(position, [4, 6, 5, 4, 7, 6], front())
    const copy = slab.clone()
    copy.position.set(10, 0, 0)
    root.add(slab, copy)
    let tightened = 0
    const backs = buildBackFaces(root, [slab, copy], () => tightened++)

    expect(backs.covered).toBe(2)
    expect(backs.meshes).toHaveLength(2)
    expect(backs.meshes[0].geometry).toBe(backs.meshes[1].geometry)
    expect(tightened).toBe(1)
    root.updateMatrixWorld(true)
    expect(backs.meshes[1].matrixWorld.equals(copy.matrixWorld)).toBe(true)
    backs.dispose()
    expect(slab.geometry.getAttribute('position')).toBe(position)
  })

  it('no back face: cutout, translucent, double-sided, hidden, no index', () => {
    const root = new THREE.Group()
    const position = new THREE.BufferAttribute(POSITIONS, 3)
    const cutout = surface(position, [0, 2, 1], new THREE.MeshStandardMaterial({ alphaTest: 0.5 }))
    const glass = surface(position, [0, 2, 1], new THREE.MeshStandardMaterial({ transparent: true }))
    const both = surface(position, [0, 2, 1], new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))
    const hidden = surface(position, [0, 2, 1], front())
    hidden.visible = false
    const loose = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', position), front())
    root.add(cutout, glass, both, hidden, loose)
    const backs = buildBackFaces(root, [cutout, glass, both, hidden, loose], noTighten)
    expect(backs.covered).toBe(0)
    expect(backs.meshes).toHaveLength(0)
    expect(backsOf(root)).toHaveLength(0)
    backs.dispose()
  })

  it('disposing removes the back faces, frees their material once, and leaves the vertices to the surfaces', () => {
    const root = new THREE.Group()
    const position = new THREE.BufferAttribute(POSITIONS, 3)
    const other = new THREE.BufferAttribute(POSITIONS.slice(), 3)
    const a = surface(position, [0, 2, 1], front())
    const b = surface(other, [4, 6, 5], front())
    root.add(a, b)
    const backs = buildBackFaces(root, [a, b], noTighten)
    const material = backs.meshes[0].material as THREE.Material
    let released = 0
    material.addEventListener('dispose', () => released++)
    const geometries = backs.meshes.map((m) => m.geometry)
    backs.dispose()
    expect(backsOf(root)).toHaveLength(0)
    expect(released).toBe(1)
    for (const g of geometries) expect(g.getAttribute('position')).toBeUndefined()
    expect(a.geometry.getAttribute('position')).toBe(position)
  })
})

describe('buildBackFaces, instanced map batches', () => {
  function batchOf(material: THREE.Material): THREE.BatchedMesh {
    const batch = new THREE.BatchedMesh(2, 4, 6, material)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3))
    g.setIndex([0, 3, 2, 0, 2, 1])
    const id = batch.addGeometry(g)
    batch.addInstance(id)
    batch.addInstance(id)
    return batch
  }

  it('gives a front-sided batch a back sibling drawing its instances, and gives it back its hook on dispose', () => {
    const root = new THREE.Group()
    const batch = batchOf(front())
    root.add(batch)
    const hook = batch.onBeforeRender
    const backs = buildBackFaces(root, [], noTighten, [batch as unknown as THREE.Mesh])
    expect(backs.covered).toBe(1)
    expect(backs.meshes).toHaveLength(1)
    const back = backs.meshes[0] as unknown as THREE.BatchedMesh
    expect(back.isBatchedMesh).toBe(true)
    expect(back.name).toBe(BACK_FACE_NAME)
    expect(back.parent).toBe(root)
    expect(back.geometry).toBe(batch.geometry)
    expect((back.material as THREE.Material).side).toBe(THREE.BackSide)
    expect(back.castShadow).toBe(false)
    expect(back.userData.noOutline).toBe(true)
    expect(batch.onBeforeRender).not.toBe(hook)
    backs.dispose()
    expect(back.parent).toBeNull()
    expect(batch.onBeforeRender).toBe(hook)
  })

  it('leaves a cut, see-through or double-sided batch without a back', () => {
    const root = new THREE.Group()
    const batches = [
      batchOf(new THREE.MeshStandardMaterial({ alphaTest: 0.5 })),
      batchOf(new THREE.MeshStandardMaterial({ transparent: true })),
      batchOf(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide })),
    ]
    for (const b of batches) root.add(b)
    const backs = buildBackFaces(root, [], noTighten, batches as unknown as THREE.Mesh[])
    expect(backs.meshes).toHaveLength(0)
    backs.dispose()
  })
})
