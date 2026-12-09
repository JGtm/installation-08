// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildInstancedRays, INSTANCED_RAYS_NAME, raySide } from './instancedRays3d'
import { bodySurfaces } from './ragdollPatch3d'
import { drawnBy, surfaceFamily, tagSurface } from './surfaceProbe3d'

// A 2 x 2 floor tile at y = 0, facing up (+y) when `up`, its winding reversed otherwise.
function tile(up = true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3))
  g.setIndex(up ? [0, 3, 2, 0, 2, 1] : [0, 2, 3, 0, 1, 2])
  return g
}

function node(family: string, matrices: THREE.Matrix4[], up = true): THREE.InstancedMesh {
  const material = new THREE.MeshStandardMaterial()
  const inst = new THREE.InstancedMesh(tile(up), material, matrices.length)
  matrices.forEach((m, i) => inst.setMatrixAt(i, m))
  tagSurface(inst, material, undefined, family)
  return inst
}

const tighten = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox()
  g.computeBoundingSphere()
}

function downAt(x: number, z: number): THREE.Raycaster {
  return new THREE.Raycaster(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0))
}

describe('raySide', () => {
  it('keeps the side, and swaps front and back for a mirrored pose', () => {
    expect(raySide(THREE.FrontSide, false)).toBe(THREE.FrontSide)
    expect(raySide(THREE.FrontSide, true)).toBe(THREE.BackSide)
    expect(raySide(THREE.BackSide, true)).toBe(THREE.FrontSide)
    expect(raySide(THREE.DoubleSide, true)).toBe(THREE.DoubleSide)
  })
})

describe('buildInstancedRays', () => {
  it('gives each non-plant placement a hidden ray mesh where the merged map had its triangles', () => {
    const scene = new THREE.Scene()
    const root = new THREE.Group()
    scene.add(root)
    const walls = node('structure', [new THREE.Matrix4().makeTranslation(0, 0, 0), new THREE.Matrix4().makeTranslation(10, 0, 0)])
    root.add(walls)
    const plants = node('structure', [new THREE.Matrix4().makeTranslation(30, 0, 0)])
    root.add(plants)
    const crates = node('decor', [new THREE.Matrix4().makeTranslation(40, 0, 0)])
    root.add(crates)
    const drawer = new THREE.Mesh()
    const rays = buildInstancedRays(root, [
      { inst: walls, drawer, foliage: false },
      { inst: plants, drawer, foliage: true },
      { inst: crates, drawer, foliage: false },
    ], tighten)
    expect(rays.meshes).toHaveLength(3)
    expect(rays.pickables).toHaveLength(2)
    expect(rays.decor).toHaveLength(1)
    expect(rays.structureGeometries).toHaveLength(1)
    expect(rays.group?.visible).toBe(false)
    expect(rays.group?.name).toBe(INSTANCED_RAYS_NAME)
    expect(rays.group?.parent).toBe(root)
    expect(surfaceFamily(rays.pickables[1])).toBe('structure')
    expect(drawnBy(rays.pickables[1])).toBe(drawer)
    // The second wall placement answers the ground ray at its own place; the plant placement answers none.
    const hit = downAt(10.5, 0.5).intersectObjects(rays.pickables, false)[0]
    expect(hit?.object).toBe(rays.pickables[1])
    expect(hit?.point.y).toBeCloseTo(0)
    expect(downAt(30, 0).intersectObjects(rays.meshes, false)).toHaveLength(0)
    // The ray geometry owns a copy of the index (the ray index reorders it), not the node's.
    expect(rays.structureGeometries[0].index).not.toBe(walls.geometry.index)
    expect(rays.structureGeometries[0].getAttribute('position')).toBe(walls.geometry.getAttribute('position'))
    rays.dispose()
    expect(rays.group?.parent).toBeNull()
    expect(walls.geometry.getAttribute('position')).toBeDefined()
  })

  it('answers a mirrored placement on the face the world sees', () => {
    const root = new THREE.Group()
    // The export reverses a mirrored group's winding in object space; the mirror turns it back up.
    const mirrored = node('structure', [new THREE.Matrix4().makeScale(1, 1, -1)], false)
    root.add(mirrored)
    const rays = buildInstancedRays(root, [{ inst: mirrored, drawer: new THREE.Mesh(), foliage: false }], tighten)
    expect((rays.pickables[0].material as THREE.Material).side).toBe(THREE.BackSide)
    expect(downAt(0.5, 0.5).intersectObjects(rays.pickables, false)).toHaveLength(1)
  })

  it('stops a ragdoll with the ray meshes, never with the drawn instanced copy', () => {
    const scene = new THREE.Scene()
    const root = new THREE.Group()
    scene.add(root)
    const floor = new THREE.Mesh(tile(), new THREE.MeshStandardMaterial())
    tagSurface(floor, floor.material as THREE.Material, undefined, 'structure')
    root.add(floor)
    const crates = node('decor', [new THREE.Matrix4().makeTranslation(4, 0, 0), new THREE.Matrix4().makeTranslation(8, 0, 0)])
    root.add(crates)
    const rays = buildInstancedRays(root, [{ inst: crates, drawer: crates, foliage: false }], tighten)
    const bodies = bodySurfaces([floor])
    expect(bodies).toContain(floor)
    expect(bodies).not.toContain(crates)
    for (const m of rays.decor) expect(bodies).toContain(m)
    expect(bodies).toHaveLength(3)
  })

  it('places nothing without a non-plant placement', () => {
    const root = new THREE.Group()
    const rays = buildInstancedRays(root, [], tighten)
    expect(rays.group).toBeNull()
    expect(root.children).toHaveLength(0)
    rays.dispose()
  })
})
