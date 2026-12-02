// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * markerObjects3d.ts — PLACED OBJECTS THE GAME DOES NOT DRAW.
 *
 * A variant's object layer publishes its object table (`levelupObjects`, boxes in game axes).
 * Some types are only editor markers: the game never shows them. Their triangles are removed
 * from the surfaces before everything else (bounds, collisions, material merge). The weapon
 * rack (1649659840) is not one: the layer draws its real Forge kit.
 */
import * as THREE from 'three'

import { float32Positions, plainIndex } from './vertexRead3d'

/** Placed object types that are only markers: a wall weapon's ground block. */
export const MARKER_OBJECT_TYPES: ReadonlySet<number> = new Set([0xe93f446d])

// An object's vertex is inside its box, within the publication's rounding.
const BOX_SLACK = 0.02

interface PlacedBox {
  type: number
  min: [number, number, number]
  max: [number, number, number]
}

/** markerBoxes: the boxes (game axes) of the published table's marker objects. */
export function markerBoxes(objects: unknown): THREE.Box3[] {
  if (!Array.isArray(objects)) return []
  return (objects as PlacedBox[])
    .filter((o) => MARKER_OBJECT_TYPES.has(o.type >>> 0))
    .map((o) => new THREE.Box3(new THREE.Vector3(...o.min).subScalar(BOX_SLACK), new THREE.Vector3(...o.max).addScalar(BOX_SLACK)))
}

/**
 * dropTriangles removes from `geometry` (indexed) the triangles whose three vertices, carried
 * by `world` then brought back to game axes, lie in the same box of `boxes`. Returns the
 * number removed.
 */
export function dropTriangles(geometry: THREE.BufferGeometry, world: THREE.Matrix4, boxes: readonly THREE.Box3[]): number {
  const index = geometry.index
  const position = geometry.getAttribute('position')
  if (!index || !position || boxes.length === 0) return 0
  const toGame = gameAxes(position, world)
  const ids = plainIndex(index)
  const pa = new THREE.Vector3()
  const pb = new THREE.Vector3()
  const pc = new THREE.Vector3()
  const kept: number[] = []
  for (let t = 0; t < index.count; t += 3) {
    const a = ids ? ids[t] : index.getX(t)
    const b = ids ? ids[t + 1] : index.getX(t + 1)
    const c = ids ? ids[t + 2] : index.getX(t + 2)
    // Each vertex is placed once, not once per box; most triangles stop at their first vertex.
    toGame(a, pa)
    if (!boxes.some((box) => box.containsPoint(pa))) {
      kept.push(a, b, c)
      continue
    }
    toGame(b, pb)
    toGame(c, pc)
    if (boxes.some((box) => box.containsPoint(pa) && box.containsPoint(pb) && box.containsPoint(pc))) continue
    kept.push(a, b, c)
  }
  const dropped = (index.count - kept.length) / 3
  if (dropped > 0) geometry.setIndex(kept)
  return dropped
}

/**
 * gameAxes: places vertex `i` of `position` by `world`, then turns three's axes (x, y up, z) into
 * the game's (x, -z, y up), into `out`. A float32 attribute is read from its array (`vertexRead3d`)
 * with `Vector3.applyMatrix4`'s arithmetic in its order: the same numbers as the accessors.
 */
function gameAxes(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, world: THREE.Matrix4): (i: number, out: THREE.Vector3) => void {
  const fast = float32Positions(position)
  if (!fast) return (i, out) => {
    out.fromBufferAttribute(position, i).applyMatrix4(world)
    out.set(out.x, -out.z, out.y)
  }
  const { array, stride, offset } = fast
  const e = world.elements
  return (i, out) => {
    const o = i * stride + offset
    const x = array[o]
    const y = array[o + 1]
    const z = array[o + 2]
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
    out.set((e[0] * x + e[4] * y + e[8] * z + e[12]) * w, -((e[2] * x + e[6] * y + e[10] * z + e[14]) * w), (e[1] * x + e[5] * y + e[9] * z + e[13]) * w)
  }
}

/** dropMarkerObjects removes `scene`'s surfaces' marker objects from its published table. */
export function dropMarkerObjects(scene: THREE.Object3D): void {
  const boxes = markerBoxes(scene.userData.levelupObjects)
  if (boxes.length === 0) return
  scene.updateMatrixWorld(true)
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) dropTriangles(o.geometry, o.matrixWorld, boxes)
  })
}
