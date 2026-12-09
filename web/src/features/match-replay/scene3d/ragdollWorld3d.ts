// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ragdollWorld3d.ts — THE MAP THE RAGDOLL WORKER READS BY ITSELF.
 *
 * Why: a death's bake reads the map's triangles around it (`MeshTriangleSource.trianglesIn`,
 * a `shapecast` over each body surface's index), and with the worker that read was answered ON
 * THE MAIN THREAD ('patch' answered as 'tris' in `ragdollBakery3d.onWorkerMessage`): 219 answers
 * in 25 s, 5.4 ms average and 13-18 ms worst, in 90 of the 155 slowest frames. Instead the
 * worker gets the whole map once (its arrays and trees first, then one `worldMesh` message per
 * body surface, sliced out of the frame budget) and reads its own patches.
 *
 * The sharing: the map's surfaces do NOT own their vertex buffers. A GLB's surfaces share large
 * vertex buffers (three.js's own note, `tightenBounds`'s header, mapModel.ts:828-833: "A GLB's
 * surfaces share one vertex buffer"), and the copies `geometryPerMaterial` makes for surfaces a
 * material split (mapModel.ts:813-823) carry the SAME attribute objects and the SAME index
 * attribute, so dozens of body-surface meshes can read one position array and one index array.
 * A variant layer compounds it: `layerBatch3d.ts:30` notes "The GLB's surfaces share large
 * vertex buffers", and `backFaces3d.ts:74-80` builds one back-face geometry per shared
 * (position, indices) group over the SAME position attribute. The bounds trees follow: the
 * trees `indexSurfaces` builds are per DISTINCT geometry (mapModel.ts:872, 887-898,
 * `geometriesOf`'s header at 852-856: "its ray index as well as its bounds, taken in its own
 * frame, hold for all of its placements"), so every mesh over one geometry reads the same tree.
 * Counting each mesh's arrays per mesh (the old `worldBytesOf`) multiplied one 2 GB shared
 * position buffer by every mesh over it: `window.__it3dRagdoll` read `worldBytes` 310 GB on
 * Streets (2026-11-28) and the 256 MB cap refused a world that fits with room to spare.
 *
 * How it is sent instead: each DISTINCT array and each DISTINCT tree goes ONCE. `worldMeshesOf`
 * hands the bakery a `WorldGather`: the shared tables (one `WorldArray` per distinct position or
 * index array, one `WorldTree` per distinct geometry, in first-use order), the meshes (which
 * reference their arrays and tree by id, and carry only their `matrixWorld`), and `bytes`, the
 * sum of every distinct buffer exactly once (plus a mesh's float64 matrix). The bakery sends the
 * tables first, one `worldArray` message per entry (each sliced like a mesh), then the meshes;
 * the worker builds the world only when both tables and all meshes of a generation have arrived.
 *
 * How the bakes stay bit-identical: the worker runs the SAME `MeshTriangleSource` code on
 * copies of the SAME meshes, in the SAME order. A mesh copy carries its index array, its
 * position array (the attribute's own floats; a non-trivially-stored attribute is copied into a
 * plain array), its `matrixWorld` as sent, and the mesh's own bounds tree
 * (`MeshBVH.serialize`, `cloneBuffers: false`: `postMessage`'s structured clone copies the
 * buffers once, and they are NEVER transferred, or the main thread's geometry and tree would
 * be detached). `MeshBVH.deserialize` rebuilds the same tree (same node data, same leaf order,
 * same `shapecast` traversal), so `trianglesIn` visits the same leaf ranges in the same order
 * and `keep` writes the same floats (its world transform reproduces `Vector3.applyMatrix4` to
 * the bit). Sending each array once changes none of that: the worker re-attaches the SAME typed
 * arrays to every mesh over them, in the SAME mesh order, so a shared geometry keeps ONE
 * `BufferGeometry` (and its one deserialized tree) on the worker, exactly as on the main
 * thread, and the shapecast order and results stay identical.
 *
 * The sent matrix is a snapshot: a body-surface mesh can move during a match (the map's motion
 * nodes, `mapMotion3d` poses them each frame, Recharge's pillars, and the meshes can sit in the
 * map root that `bodySurfaces` traverses) and a variant's skinned Forge props are posed by
 * `poseForgeProps`. For that, and only for that, the bakery checks each mesh's current
 * `matrixWorld` against the sent snapshot when it sends a bake (`RagdollBakery.worldValid`): a
 * mismatch sends that bake's matrices in the seed and the worker applies them to the copies;
 * dev builds `console.warn` once per mesh. With the world not yet complete, or too big to send,
 * the old request path ('patch' / 'tris') keeps working: the worker falls back to it.
 */
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'

import { MeshTriangleSource } from './ragdollPatch3d'

/**
 * The runtime shape of `MeshBVH.serialize`'s result (the installed 0.8.3 carries no
 * `indirectBuffer` in its `.d.ts`; `bvhCache.ts` names the same gap): a tree's own buffers are
 * the `roots`' ArrayBuffers plus an optional indirect buffer, the index aside (it is an array,
 * sent and counted once as a `WorldArray`).
 */
interface TreeBuffers {
  roots: ArrayBuffer[]
  indirectBuffer: ArrayBuffer | null
}

/**
 * One distinct typed array of the world, sent once (`worldArray`). Two views over the same
 * underlying `ArrayBuffer` count as one array (the buffer's identity plus the view's
 * byteOffset/length, see `worldMeshesOf`'s `keyOf`): a `postMessage` without a transfer copies
 * a view's buffer once no matter how many views reference it.
 */
export interface WorldArray {
  id: number
  array: Float32Array | Uint8Array | Uint16Array | Uint32Array
}

/** One distinct bounds tree of the world (the trees of every mesh over one geometry are ONE), sent once (`worldArray`). */
export interface WorldTree {
  id: number
  /** The tree's node buffers, `MeshBVH.serialize(tree, { cloneBuffers: false }).roots`. */
  roots: ArrayBuffer[]
  /** The tree's indirect buffer (null here: the map's trees are built directly). */
  indirectBuffer: ArrayBuffer | null
}

/** What the worker needs of a body-surface mesh (structured-clone friendly, one per message). */
export interface WorldMesh {
  /** The id of the mesh's position array (a `WorldArray` of the generation). */
  posId: number
  /** The id of the mesh's index array (a `WorldArray` of the generation). */
  indexId: number
  /** The id of the mesh's bounds tree (a `WorldTree`; shared by every mesh over one geometry). */
  treeId: number
  /**
   * The mesh's `matrixWorld`, as it stood when this message was sent. `number[]` (float64), not a
   * `Float32Array`: three's `matrixWorld.elements` is float64, and the worker's world-space read
   * must be bit-identical to the main thread's, so the matrix must not be rounded to float32.
   */
  matrix: number[]
}

/** main -> worker: one distinct array or tree of generation `gen`, index `i` of `count`. */
export type WorkerWorldArray = { type: 'worldArray'; gen: number; i: number; count: number; array: WorldArray | WorldTree }

/** main -> worker: mesh `i` of `count`, generation `gen` (older generations are dropped). */
export type WorkerWorldIn = { type: 'worldMesh'; gen: number; i: number; count: number; mesh: WorldMesh }

/** worker -> main: generation `gen`'s arrays, trees and meshes are all here and usable. */
export type WorkerWorldOut = { type: 'worldReady'; gen: number }

/** The world as gathered by `worldMeshesOf`: its distinct arrays, trees, meshes and total size. */
export interface WorldGather {
  arrays: WorldArray[]
  trees: WorldTree[]
  meshes: WorldMesh[]
  /** The bytes of the world as sent: every distinct buffer exactly once (plus the matrices). */
  bytes: number
  /** The surface each sent mesh came from, aligned with meshes (a skipped surface has no entry). */
  sources: THREE.Mesh[]
}

/**
 * worldMeshesOf: one `WorldMesh` per surface mesh, in order, with its tree built (the
 * `MeshTriangleSource` constructor's rule: a mesh without a tree gets one) and its arrays and
 * tree registered in the generation's shared tables (see the module header for the sharing and
 * why each one goes once).
 */
export function worldMeshesOf(surfaces: readonly THREE.Mesh[]): WorldGather {
  const out: WorldMesh[] = []
  /** The surface each sent mesh came from, aligned with out (a skipped surface has no entry). */
  const sources: THREE.Mesh[] = []
  const arrays: WorldArray[] = []
  const trees: WorldTree[] = []
  /**
   * The identity of a typed array: its underlying `ArrayBuffer` OBJECT (two views over one buffer
   * are one array on the wire, the brief's "the underlying ArrayBuffer plus byteOffset/length"),
   * plus the view's place in it (a `BufferAttribute` over a bigger parent buffer is its own view,
   * and a second view of the same bytes is the same array). Two DISTINCT buffers never collide,
   * even when they are the same size (keying by size alone once let one mesh's position array
   * stand in for another's).
   */
  // `a.buffer` is `ArrayBufferLike` (could be a SharedArrayBuffer); the identity of the buffer
  // object is all that is needed, and a SharedArrayBuffer is still one distinct object per tree.
  const arrayIds = new Map<ArrayBufferLike, Map<string, number>>()
  const idOfArray = (a: Float32Array | Uint8Array | Uint16Array | Uint32Array): number => {
    const buffer = a.buffer as ArrayBufferLike
    const key = `${a.byteOffset}|${a.byteLength}|${a.BYTES_PER_ELEMENT}`
    let bySpan = arrayIds.get(buffer)
    if (!bySpan) arrayIds.set(buffer, (bySpan = new Map()))
    const found = bySpan.get(key)
    if (found !== undefined) return found
    const id = arrays.length
    arrays.push({ id, array: a })
    bySpan.set(key, id)
    return id
  }
  /** The identity of a bounds tree: the geometry it was built for (per `indexSurfaces`, one tree
   *  per distinct geometry, so every mesh over that geometry reads this one). */
  const treeIds = new Map<THREE.BufferGeometry, number>()
  const idOfTree = (geo: THREE.BufferGeometry): number => {
    const found = treeIds.get(geo)
    if (found !== undefined) return found
    const data = MeshBVH.serialize(geo.boundsTree as MeshBVH, { cloneBuffers: false }) as unknown as TreeBuffers
    const id = trees.length
    trees.push({ id, roots: data.roots, indirectBuffer: data.indirectBuffer })
    treeIds.set(geo, id)
    return id
  }
  let bytes = 0
  for (const m of surfaces) {
    const geo = m.geometry
    const index = geo.index
    if (!index) continue
    if (!geo.boundsTree) geo.computeBoundsTree()
    const pos = geo.attributes.position
    if (!pos || pos.itemSize !== 3) continue
    const isInt = pos instanceof THREE.InterleavedBufferAttribute
    const plain = isInt || (pos.array as Float32Array).byteLength < pos.count * 12
    let arr: Float32Array
    if (plain) {
      // A non-trivially-stored attribute is copied into a plain array (a fresh buffer, always
      // distinct: it counts once, on this mesh).
      arr = new Float32Array(3 * pos.count)
      for (let i = 0; i < pos.count; i++) {
        arr[3 * i] = pos.getX(i)
        arr[3 * i + 1] = pos.getY(i)
        arr[3 * i + 2] = pos.getZ(i)
      }
    } else {
      arr = pos.array as Float32Array
    }
    const posId = idOfArray(arr)
    const indexId = idOfArray(index.array as Uint8Array | Uint16Array | Uint32Array | Float32Array)
    const treeId = idOfTree(geo)
    out.push({
      posId,
      indexId,
      treeId,
      matrix: [...m.matrixWorld.elements],
    })
    sources.push(m)
    bytes += 16 * 8 // the mesh's own float64 matrix
  }
  // The arrays and the trees' own buffers, each exactly once (the shared ones counted, not
  // multiplied, by the meshes over them).
  for (const a of arrays) bytes += a.array.byteLength
  for (const t of trees) {
    for (const root of t.roots) bytes += root.byteLength
    if (t.indirectBuffer) bytes += t.indirectBuffer.byteLength
  }
  return { arrays, trees, meshes: out, bytes, sources }
}

/**
 * worldSource: the worker's map from its received arrays, trees and meshes (the same order the
 * main thread gathered them): a plain `BufferGeometry` per DISTINCT shared geometry (one, shared
 * by every mesh over it, exactly as on the main thread) with a deserialized tree, a mesh whose
 * world matrix holds the sent snapshot and is not recomputed, and the SAME `MeshTriangleSource`
 * over them. The shared typed arrays are re-attached by reference, so the worker's world holds
 * one copy of each, the way the main thread's scene does.
 */
/** The world the worker keeps: the source (to read patches) and the meshes (to re-apply matrices). */
export interface WorldSource {
  /** The `MeshTriangleSource` the jobs read their patches from. */
  source: MeshTriangleSource
  /** The meshes it reads, in order (their matrices are re-applied by `applyWorldMatrices`). */
  meshes: THREE.Mesh[]
  /** Each mesh's matrix as sent (the snapshot every bake starts from). */
  snapshot: number[][]
}

/** A mesh whose current matrix left the snapshot: its index in the sent order and its matrix now. */
export interface MovedMatrix {
  i: number
  m: number[]
}

export function worldSource(arrays: readonly WorldArray[], trees: readonly WorldTree[], meshes: readonly WorldMesh[]): WorldSource {
  const arrayById = new Map<number, Float32Array | Uint8Array | Uint16Array | Uint32Array>(arrays.map((a) => [a.id, a.array]))
  const treeById = new Map<number, WorldTree>(trees.map((t) => [t.id, t]))
  /**
   * One `BufferGeometry` per distinct sent geometry. The map's surfaces share their vertex BUFFERS
   * but not their geometries (each carries its own bounds tree), so this is one geometry per
   * mesh in practice; if the main thread ever did share one geometry across meshes (same position,
   * index and tree ids), they would collapse to one here and share its one deserialized tree,
   * exactly as on the main thread (the shapecast order and results stay identical either way).
   * The position and index arrays are re-attached BY REFERENCE, so a buffer shared by many
   * geometries is held once, not cloned per geometry.
   */
  const geoByKey = new Map<string, THREE.BufferGeometry>()
  const scene = meshes.map((d) => {
    const pos = arrayById.get(d.posId) as Float32Array
    const index = arrayById.get(d.indexId) as Uint8Array | Uint16Array | Uint32Array
    const tree = treeById.get(d.treeId)
    if (!pos || !index || !tree) throw new Error(`ragdoll world: missing array or tree of a sent mesh (ids ${d.posId} ${d.indexId} ${d.treeId})`)
    const key = `${d.posId}|${d.indexId}|${d.treeId}`
    let geo = geoByKey.get(key)
    if (!geo) {
      geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      // `setIndex: true` (not the old world's `false`): it re-attaches the index the tree was
      // built from (the build REORDERS the index: triangle t is `index[3t..3t+2]`, read by
      // `trianglesIn`). A geometry whose own index differs (a mesh over a shared array with its
      // own ordering) would otherwise shapecast in the wrong leaf order.
      geo.boundsTree = MeshBVH.deserialize({ roots: tree.roots, index, indirectBuffer: tree.indirectBuffer } as never, geo, { setIndex: true })
      geoByKey.set(key, geo)
    }
    const m = new THREE.Mesh(geo)
    // Copy the float64 elements directly (not through a Float32Array, which would round them).
    for (let j = 0; j < 16; j++) m.matrixWorld.elements[j] = d.matrix[j]
    m.matrixAutoUpdate = false
    return m
  })
  // The real source: every mesh carries its deserialized tree, so its constructor reads no new
  // tree; `trianglesIn` is the main thread's own code over the same mesh order.
  return { source: new MeshTriangleSource(scene), meshes: scene, snapshot: meshes.map((d) => d.matrix) }
}

/**
 * applyWorldMatrices poses the world for one bake: every mesh back to its snapshot (a mesh moved
 * for an earlier bake may be back in place), then each `moved` mesh at its current matrix.
 */
export function applyWorldMatrices(world: WorldSource, moved: readonly MovedMatrix[] | undefined): void {
  for (let i = 0; i < world.meshes.length; i++) {
    const e = world.meshes[i].matrixWorld.elements
    const s = world.snapshot[i]
    for (let j = 0; j < 16; j++) e[j] = s[j]
  }
  if (!moved) return
  for (const { i, m } of moved) {
    const mesh = world.meshes[i]
    if (!mesh) continue
    for (let j = 0; j < 16; j++) mesh.matrixWorld.elements[j] = m[j]
  }
}

/**
 * movedMatrices: the sent meshes whose current matrix differs from the snapshot, null when none
 * moved. `sources` and `sent` are aligned (`worldMeshesOf`). Per bake, 16 compares a mesh.
 */
export function movedMatrices(sources: readonly THREE.Mesh[], sent: readonly WorldMesh[]): MovedMatrix[] | null {
  let out: MovedMatrix[] | null = null
  for (let i = 0; i < sources.length && i < sent.length; i++) {
    const cur = sources[i].matrixWorld.elements
    const was = sent[i].matrix
    for (let j = 0; j < 16; j++) {
      if (cur[j] !== was[j]) {
        ;(out ??= []).push({ i, m: [...cur] })
        break
      }
    }
  }
  return out
}
