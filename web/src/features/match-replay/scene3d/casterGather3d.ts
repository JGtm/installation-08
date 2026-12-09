// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * casterGather3d.ts — THE SURFACE CASTER'S CUBE LISTING AND GATHER, shared by the main thread
 * (`SurfaceCaster.cube` / `build`) and the caster's worker (`surfaceCasterWorker3d`, once it holds
 * the caster's map, `SurfaceCaster.shareWorld`). Both threads run this one code over the same
 * trees and the same float64 matrices, so a cube's candidate list, its gathered triangles (the same
 * floats in the same order), its split and so its tree are the same whichever thread made them.
 */
import * as THREE from 'three'
import type { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh'

/** The top cube edge (world units). A power of two: the cube indices and boundaries are exact. */
export const CELL = 2
/** A cube takes the triangles within this margin of it, so a hit on its edge is not lost. */
export const MARGIN = 0.05
/** A cube with more triangles than this is split in eight (its gathering stops there), down to MAX_LEVEL. */
export const TREE_MAX_TRIANGLES = 8000
/** The deepest split: a cube of CELL / 2^MAX_LEVEL takes all its triangles. */
export const MAX_LEVEL = 2

/** A mesh a cube lists or gathers from: its tree and its pose (world matrix and inverse). */
export interface GatherSource {
  tree: MeshBVH
  world: THREE.Matrix4
  inverse: THREE.Matrix4
}

/** The triangle (a, b, c) has a box that meets `box`. */
export function meets(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, box: THREE.Box3): boolean {
  return !(Math.max(a.x, b.x, c.x) < box.min.x || Math.min(a.x, b.x, c.x) > box.max.x
    || Math.max(a.y, b.y, c.y) < box.min.y || Math.min(a.y, b.y, c.y) > box.max.y
    || Math.max(a.z, b.z, c.z) < box.min.z || Math.min(a.z, b.z, c.z) > box.max.z)
}

export function sizeOf(level: number): number {
  return CELL / 2 ** level
}

/** cubeBox: cube (i, j, k) at `level`, grown by MARGIN, into `out`. */
export function cubeBox(level: number, i: number, j: number, k: number, out = new THREE.Box3()): THREE.Box3 {
  const s = sizeOf(level)
  out.min.set(i * s - MARGIN, j * s - MARGIN, k * s - MARGIN)
  out.max.set((i + 1) * s + MARGIN, (j + 1) * s + MARGIN, (k + 1) * s + MARGIN)
  return out
}

const LOCAL = new THREE.Box3()
const A = new THREE.Vector3()
const B = new THREE.Vector3()
const C = new THREE.Vector3()
/** The gather scratch (a cube's world triangles, 9 floats a triangle; grown by doubling). */
let TRIS = new Float32Array(1024 * 9)

/**
 * hasTriangleIn: whether mesh `r` has a triangle whose box meets the world box `box` (its tree
 * walked down to the first one): the listing test of a cube.
 */
export function hasTriangleIn(r: GatherSource, box: THREE.Box3): boolean {
  LOCAL.copy(box).applyMatrix4(r.inverse)
  return r.tree.shapecast({
    intersectsBounds: (b: THREE.Box3) => b.intersectsBox(LOCAL),
    intersectsTriangle: (t: ExtendedTriangle) => meets(t.a, t.b, t.c, LOCAL),
  })
}

/** A gather's result: the floats written to `tris` (9 a triangle; valid until the next gather), and whether the cube splits. */
export interface Gathered {
  n: number
  split: boolean
  tris: Float32Array
}

/**
 * gatherCube: the world triangles of `candidates` that meet cube (i, j, k) at `level` (grown by
 * MARGIN), in candidate order and each tree's traversal order, into the module's scratch. Past the
 * cap (TREE_MAX_TRIANGLES, none below MAX_LEVEL) it stops and says the cube splits.
 */
export function gatherCube(level: number, i: number, j: number, k: number, candidates: readonly GatherSource[]): Gathered {
  const box = cubeBox(level, i, j, k)
  let n = 0
  const cap = level < MAX_LEVEL ? TREE_MAX_TRIANGLES * 9 : Infinity
  for (const c of candidates) {
    // The cube's box in the mesh's space (a box holding its turned image): a triangle whose own
    // box misses it misses the cube itself, so only the others are taken to world space.
    LOCAL.copy(box).applyMatrix4(c.inverse)
    c.tree.shapecast({
      intersectsBounds: (b: THREE.Box3) => b.intersectsBox(LOCAL),
      intersectsTriangle: (t: ExtendedTriangle) => {
        if (!meets(t.a, t.b, t.c, LOCAL)) return false
        A.copy(t.a).applyMatrix4(c.world)
        B.copy(t.b).applyMatrix4(c.world)
        C.copy(t.c).applyMatrix4(c.world)
        if (!meets(A, B, C, box)) return false
        if (n + 9 > TRIS.length) {
          const grown = new Float32Array(TRIS.length * 2)
          grown.set(TRIS)
          TRIS = grown
        }
        TRIS[n] = A.x; TRIS[n + 1] = A.y; TRIS[n + 2] = A.z
        TRIS[n + 3] = B.x; TRIS[n + 4] = B.y; TRIS[n + 5] = B.z
        TRIS[n + 6] = C.x; TRIS[n + 7] = C.y; TRIS[n + 8] = C.z
        n += 9
        return n > cap
      },
    })
    if (n > cap) break
  }
  return { n, split: n > cap, tris: TRIS }
}
