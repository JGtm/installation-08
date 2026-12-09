// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * instancedRays3d.ts — THE RAYS OF THE INSTANCED MAP MESHES (docs/PERFORMANCE.md 7.2).
 *
 * Since BuildFormat 133 every mesh a structure places 16+ times leaves the merged map and is drawn
 * as instances of one LevelBatch (`plantBatch3d`). What the merged map gave its placements besides
 * drawing them is given back here: one hidden mesh per placement, sharing one geometry (the node's
 * finest level: its position attribute and a copy of its index, which the ray index reorders) and
 * carrying the placement's transform, exactly the shape the map's other ray surfaces have (a hidden
 * surface drawn by another mesh, `markDrawnBy`). So the ground and reticle rays (`Ground`,
 * `NearestCaster`), the camera arm (`MeshBroadphase`), the particle casts and the ragdolls
 * (`bodySurfaces`, `worldMeshesOf`, one tree per geometry) find a wall or a prop where the merged
 * map had it, with no per-ray loop over instances.
 *
 * Which placements. The plants (`foliage`) get none: they stayed out of the ray index since they
 * went instanced (BuildFormat 128), and nine thousand of them would lengthen every ray's box walk.
 * Every other instanced node gets one per placement, tagged with its family: a structure one is a
 * ground surface (`pickables`, its geometry indexed at load with the map's), a decor or see-through
 * one stops a ragdoll as the merged decor and glass do (`bodySurfaces` finds it by its family).
 *
 * The side. A mirrored placement's winding is reversed in object space by the export (so that the
 * drawn instance, whose mirror three does not see, has the merged map's world winding). In the ray
 * mesh's own frame that face then looks backward: a front-sided surface's mirrored ray mesh answers
 * back faces, which are the world's front faces. The ray meshes take a plain material of that side
 * (no ray reader looks at a hit's material; the surface label is on the mesh).
 *
 * Where. Under one hidden group in the map's root, which three neither draws (an invisible subtree)
 * nor walks for matrices each frame (`matrixWorldAutoUpdate` off: the map does not move). Built once
 * at load; the model's dispose frees them.
 */
import * as THREE from 'three'

import { markDrawnBy, surfaceFamily } from './surfaceProbe3d'

/** The hidden group holding the ray meshes. */
export const INSTANCED_RAYS_NAME = 'instanced-rays'

/** One instanced node to give rays: its mesh as loaded (geometry, placements) and what draws it. */
export interface RaySource {
  /** The node's InstancedMesh as loaded: its finest geometry, its placements, its world matrix. */
  inst: THREE.InstancedMesh
  /** What draws it: its LevelBatch, or the InstancedMesh itself. */
  drawer: THREE.Object3D
  /** A plant: no rays. */
  foliage: boolean
}

export interface InstancedRays {
  /** The hidden group, already a child of the root (null when no node got rays). */
  group: THREE.Group | null
  /** Every ray mesh. */
  meshes: THREE.Mesh[]
  /** The structure family's: the ground surfaces. */
  pickables: THREE.Mesh[]
  /** The decor family's: they hide what is behind them, as the merged decor does (event framing). */
  decor: THREE.Mesh[]
  /** The structure family's geometries, one per node: indexed at load with the map's. */
  structureGeometries: THREE.BufferGeometry[]
  dispose(): void
}

/** The side a placement's ray mesh takes: the source's, Front and Back swapped for a mirrored pose. */
export function raySide(side: THREE.Side, mirrored: boolean): THREE.Side {
  if (side === THREE.DoubleSide || !mirrored) return side
  return side === THREE.BackSide ? THREE.FrontSide : THREE.BackSide
}

/** rayGeometry: the node's finest positions and a copy of its index (the ray index reorders it). */
function rayGeometry(source: THREE.BufferGeometry, tighten: (g: THREE.BufferGeometry) => void): THREE.BufferGeometry | null {
  const position = source.getAttribute('position')
  const index = source.index
  if (!position || !index) return null
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', position)
  g.setIndex(new THREE.BufferAttribute(index.array.slice(), 1))
  tighten(g)
  return g
}

/**
 * buildInstancedRays places under `root` one hidden ray mesh per placement of every non-plant source.
 * The sources' world matrices are read as they stand (the scene's matrices updated before the
 * batching, `prepareSurfaces`).
 */
export function buildInstancedRays(root: THREE.Object3D, sources: readonly RaySource[], tighten: (g: THREE.BufferGeometry) => void): InstancedRays {
  const meshes: THREE.Mesh[] = []
  const pickables: THREE.Mesh[] = []
  const decor: THREE.Mesh[] = []
  const structureGeometries: THREE.BufferGeometry[] = []
  const geometries: THREE.BufferGeometry[] = []
  const materials = new Map<THREE.Side, THREE.MeshBasicMaterial>()
  const materialOf = (side: THREE.Side) => {
    let m = materials.get(side)
    if (!m) {
      m = new THREE.MeshBasicMaterial({ side })
      m.name = INSTANCED_RAYS_NAME
      materials.set(side, m)
    }
    return m
  }
  root.updateMatrixWorld(true)
  const toRoot = root.matrixWorld.clone().invert()
  const local = new THREE.Matrix4()
  const placed = new THREE.Matrix4()
  for (const { inst, drawer, foliage } of sources) {
    if (foliage) continue
    const family = surfaceFamily(inst)
    if (family === null) continue
    const geometry = rayGeometry(inst.geometry, tighten)
    if (!geometry) continue
    geometries.push(geometry)
    if (family === 'structure') structureGeometries.push(geometry)
    const material = Array.isArray(inst.material) ? inst.material[0] : inst.material
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, local)
      placed.multiplyMatrices(inst.matrixWorld, local)
      const mesh = new THREE.Mesh(geometry, materialOf(raySide(material.side, placed.determinant() < 0)))
      mesh.name = INSTANCED_RAYS_NAME
      mesh.matrixAutoUpdate = false
      mesh.matrix.multiplyMatrices(toRoot, placed)
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.userData = { ...inst.userData }
      mesh.userData.instanceId = i
      markDrawnBy(mesh, drawer)
      meshes.push(mesh)
      if (family === 'structure') pickables.push(mesh)
      else if (family === 'decor') decor.push(mesh)
    }
  }
  let group: THREE.Group | null = null
  if (meshes.length > 0) {
    group = new THREE.Group()
    group.name = INSTANCED_RAYS_NAME
    group.visible = false
    group.matrixAutoUpdate = false
    for (const mesh of meshes) group.add(mesh)
    root.add(group)
    group.updateMatrixWorld(true)
    group.matrixWorldAutoUpdate = false
  }
  return {
    group,
    meshes,
    pickables,
    decor,
    structureGeometries,
    dispose() {
      group?.removeFromParent()
      for (const g of geometries) {
        g.disposeBoundsTree?.()
        // The positions are the loaded node's: only this geometry's own index is freed.
        g.deleteAttribute('position')
        g.dispose()
      }
      for (const m of materials.values()) m.dispose()
    },
  }
}
