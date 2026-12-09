// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh'
import { describe, expect, it } from 'vitest'

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree
THREE.Mesh.prototype.raycast = acceleratedRaycast

import { spartanSkeleton } from '../test/spartanSkeleton'
import { RagdollJob, seedOf, type RagdollBake, type RagdollStart } from './ragdollBake3d'
import { bonesOf } from './ragdollBones3d'
import type { KickInput, KickKind } from './ragdollKick3d'
import { MeshTriangleSource, type TriangleSource } from './ragdollPatch3d'
import { WorkerBaker, type WorkerOutMessage } from './ragdollWorkerBaker3d'
import { applyWorldMatrices, movedMatrices, worldMeshesOf, worldSource, type MovedMatrix, type WorldArray, type WorldMesh, type WorldTree } from './ragdollWorld3d'

/** The test skeleton standing at the origin, facing +X. */
function standing(): { root: THREE.Group; bones: THREE.Bone[]; names: string[] } {
  const root = spartanSkeleton()
  root.updateMatrixWorld(true)
  const bones = bonesOf(root)
  return { root, bones, names: bones.map((b) => b.name) }
}

/** A flat floor at height `y` (a real mesh: two large triangles, `size` u across), `matrixWorld` applied. */
function floorMesh(y = 0, matrix?: THREE.Matrix4, size = 200): THREE.Mesh {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -size, y, -size, size, y, size, size, y, -size,
    -size, y, -size, -size, y, size, size, y, size,
  ], 3))
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 3, 4]), 1))
  const m = new THREE.Mesh(geo)
  if (matrix) {
    m.matrix.copy(matrix)
    m.matrixAutoUpdate = false
  }
  m.updateMatrixWorld(true)
  return m
}

/** The same death as `RagdollJob.start`'s input, built from the posed skeleton. */
function start(kind: KickKind, world: TriangleSource) {
  const s = standing()
  return { bones: s.bones, names: s.names, feet: new THREE.Vector3(), yaw: 0, kick: { ...NONE, kind }, world }
}

const NONE: Omit<KickInput, 'kind'> = { velocity: [0, 0, 0], from: null, dir: [1, 0, 0], blast: null, vehicle: null, seed: 7 }

/** The box a patch message names (min x y z, max x y z). */
function boxOf(b: readonly number[]): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]))
}

/** Feeds the baker's patch requests with `world`'s own reads until the bake is done (the request path). */
function runRequestPath(baker: WorkerBaker, s: RagdollStart, world: TriangleSource, out: WorkerOutMessage[]): RagdollBake {
  const seed = seedOf(s)
  if (!seed) throw new Error('no seed')
  baker.onMessage({ type: 'bake', id: 1, seed })
  for (;;) {
    const patch = out.find((m) => m.type === 'patch')
    if (patch && patch.type === 'patch') {
      out.splice(out.indexOf(patch), 1)
      baker.onMessage({ type: 'tris', id: patch.id, tris: world.trianglesIn(boxOf(patch.box)) })
      continue
    }
    const next = out.shift()
    if (!next) throw new Error('stalled')
    if (next.type !== 'done') throw new Error(`unexpected ${next.type}`)
    return next.bake
  }
}

/** Feeds the baker its world (the arrays and trees, then every mesh, one message each) and then the bake (the worker-read path). */
function runWorldPath(baker: WorkerBaker, s: RagdollStart, gather: { arrays: WorldArray[]; trees: WorldTree[]; meshes: WorldMesh[] }, out: WorkerOutMessage[], moved?: MovedMatrix[]): RagdollBake {
  const nArrays = gather.arrays.length + gather.trees.length
  for (let i = 0; i < nArrays; i++) {
    const entry = i < gather.arrays.length ? gather.arrays[i] : gather.trees[i - gather.arrays.length]
    baker.onMessage({ type: 'worldArray', gen: 1, i, count: nArrays, array: entry })
  }
  for (let i = 0; i < gather.meshes.length; i++) baker.onMessage({ type: 'worldMesh', gen: 1, i, count: gather.meshes.length, mesh: gather.meshes[i] })
  const ready = out.find((m) => m.type === 'worldReady')
  expect(ready).toBeTruthy()
  if (ready?.type !== 'worldReady' || ready.gen !== 1) throw new Error('the world was not confirmed')
  out.splice(out.indexOf(ready), 1)
  const seed = seedOf(s)
  if (!seed) throw new Error('no seed')
  baker.onMessage({ type: 'bake', id: 2, seed, moved })
  for (;;) {
    const patch = out.find((m) => m.type === 'patch' && m.id === 2)
    if (patch && patch.type === 'patch') {
      out.splice(out.indexOf(patch), 1)
      // The job fell back to the request path (its world read found nothing); answer it so the
      // bake can finish, and the test's own patch-count assertions catch the fallback.
      baker.onMessage({ type: 'tris', id: patch.id, tris: new Float32Array(0) })
      continue
    }
    const next = out.shift()
    if (!next) throw new Error('stalled')
    if (next.type !== 'done') throw new Error(`unexpected ${next.type}`)
    return next.bake
  }
}

function sameBake(a: RagdollBake, b: RagdollBake): void {
  expect(a.count).toBe(b.count)
  expect(Array.from(a.rot)).toEqual(Array.from(b.rot))
  expect(Array.from(a.pelvis)).toEqual(Array.from(b.pelvis))
  expect(a.seconds).toBe(b.seconds)
  expect(a.rested).toBe(b.rested)
  expect(a.names).toEqual(b.names)
}

describe('ragdoll worker world', () => {
  it('bakes the same death as the request path, for every kick, identity and moved floor', () => {
    for (const kind of ['shot', 'blast', 'melee'] as const) {
      for (const matrix of [null, new THREE.Matrix4().makeTranslation(0.4, 0, -0.3).multiply(new THREE.Matrix4().makeRotationY(0.7))]) {
        const m = floorMesh(0, matrix ?? undefined)
        const world = new MeshTriangleSource([m])
        const seedInput = start(kind, world)
        const seed = seedOf(seedInput)
        if (!seed) throw new Error('no seed')

        const main = RagdollJob.fromSeed(seed, world).advance(Infinity)
        if (!main) throw new Error('main bake failed')

        // The request path (the worker today, and the fallback the world path must not break).
        const outA: WorkerOutMessage[] = []
        const bakerA = new WorkerBaker((msg) => { outA.push(msg) })
        const byRequest = runRequestPath(bakerA, seedInput, world, outA)

        // The world path: the worker reads the map itself (no patch may be posted).
        const gather = worldMeshesOf([m])
        expect(gather.meshes).toHaveLength(1)
        const outB: WorkerOutMessage[] = []
        const bakerB = new WorkerBaker((msg) => { outB.push(msg) })
        const byWorld = runWorldPath(bakerB, seedInput, gather, outB)
        // The floor spans 40 u; the body's 3 u patches must stay inside it for the whole
        // fall (otherwise the job re-reads past its edge and the test's box would not cover).
        expect(outB.filter((msg) => msg.type === 'patch')).toHaveLength(0)

        // Bit-identical tracks, all three ways (identity matrix and moved floor).
        sameBake(byRequest, main)
        sameBake(byWorld, main)
        if (!matrix) continue
        // And when the floor MOVES after the snapshot, the seed carries the current matrix
        // and the worker applies it: still the same bake as the main thread's current read.
        const moved = new THREE.Matrix4().makeTranslation(-0.2, 0, 0.5).multiply(new THREE.Matrix4().makeRotationZ(0.2))
        m.matrixWorld.copy(moved)
        const worldNow = new MeshTriangleSource([m])
        const mainMoved = RagdollJob.fromSeed(seed, worldNow).advance(Infinity)
        if (!mainMoved) throw new Error('main bake (moved) failed')
        const outC: WorkerOutMessage[] = []
        const bakerC = new WorkerBaker((msg) => { outC.push(msg) })
        const byWorldMoved = runWorldPath(bakerC, seedInput, gather, outC, [{ i: 0, m: [...moved.elements] }])
        expect(outC.filter((msg) => msg.type === 'patch')).toHaveLength(0)
        sameBake(byWorldMoved, mainMoved)
      }
    }
  })

  it('a generation that is only partially sent keeps the request path, and a newer one replaces it', () => {
    const m = floorMesh()
    const world = new MeshTriangleSource([m])
    const seedInput = start('shot', world)
    const seed = seedOf(seedInput)
    if (!seed) throw new Error('no seed')

    const out: WorkerOutMessage[] = []
    const baker = new WorkerBaker((msg) => { out.push(msg) })
    const gather = worldMeshesOf([m])
    const second = floorMesh(0.02, new THREE.Matrix4().makeTranslation(0, 0, 1))
    // Two meshes, two distinct position arrays and trees: the merged generation's tables.
    const gather2 = worldMeshesOf([m, second])

    // No world yet: the job waits for its patch (the fallback, nothing breaks).
    baker.onMessage({ type: 'bake', id: 1, seed })
    expect(out.some((msg) => msg.type === 'patch' && msg.id === 1)).toBe(true)

    // Half of a generation (its tables, then one mesh): not usable yet, still no worldReady.
    const nArrays2 = gather2.arrays.length + gather2.trees.length
    for (let i = 0; i < nArrays2; i++) {
      const entry = i < gather2.arrays.length ? gather2.arrays[i] : gather2.trees[i - gather2.arrays.length]
      baker.onMessage({ type: 'worldArray', gen: 1, i, count: nArrays2, array: entry })
    }
    baker.onMessage({ type: 'worldMesh', gen: 1, i: 0, count: 2, mesh: gather2.meshes[0] })
    expect(out.some((msg) => msg.type === 'worldReady')).toBe(false)

    // The fallback job keeps asking for its chunks; answer them until it is done.
    for (;;) {
      const patch = out.find((msg) => msg.type === 'patch' && msg.id === 1)
      if (patch && patch.type === 'patch') {
        out.splice(out.indexOf(patch), 1)
        baker.onMessage({ type: 'tris', id: 1, tris: world.trianglesIn(boxOf(patch.box)) })
        continue
      }
      const next = out.shift()
      if (!next) throw new Error('stalled')
      if (next.type === 'done') break
      throw new Error(`unexpected ${next.type}`)
    }

    // The second mesh completes generation 1; worldReady confirms it.
    baker.onMessage({ type: 'worldMesh', gen: 1, i: 1, count: 2, mesh: gather2.meshes[1] })
    const ready = out.find((msg) => msg.type === 'worldReady')
    expect(ready).toBeTruthy()
    if (ready?.type !== 'worldReady' || ready.gen !== 1) throw new Error('no worldReady for gen 1')

    // An older generation's late mesh is dropped (no new worldReady for it).
    const before = out.filter((msg) => msg.type === 'worldReady').length
    baker.onMessage({ type: 'worldMesh', gen: 0, i: 0, count: 1, mesh: gather.meshes[0] })
    expect(out.filter((msg) => msg.type === 'worldReady')).toHaveLength(before)
  })

  it('shared arrays go once: two meshes over one position (and index) array count it once, and the worker reads the same triangles', () => {
    // Two floors over ONE shared position array and ONE shared index array (the GLB's way:
    // `mapModel.ts`'s `geometryPerMaterial` and `backFaces3d` build geometries over shared
    // attributes). Distinct trees: one per geometry (`indexSurfaces` builds per distinct
    // geometry), each tree's own buffers distinct.
    const positions = new Float32Array([-20, 0, -20, 20, 0, 20, 20, 0, -20, -20, 0, -20, -20, 0, 20, 20, 0, 20])
    const indices = new Uint16Array([0, 1, 2, 0, 3, 4])
    const geoA = new THREE.BufferGeometry()
    geoA.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geoA.setIndex(new THREE.BufferAttribute(indices, 1))
    const a = new THREE.Mesh(geoA)
    a.updateMatrixWorld(true)
    const geoB = new THREE.BufferGeometry()
    geoB.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geoB.setIndex(new THREE.BufferAttribute(indices, 1))
    const b = new THREE.Mesh(geoB)
    b.matrix.copy(new THREE.Matrix4().makeTranslation(0, 0.02, 0))
    b.matrixAutoUpdate = false
    b.updateMatrixWorld(true)

    const source = new MeshTriangleSource([a, b])
    const boxes = [
      new THREE.Box3(new THREE.Vector3(-1.2, -0.8, -1.2), new THREE.Vector3(1.2, 0.8, 1.2)),
      new THREE.Box3(new THREE.Vector3(-2, -0.5, -2), new THREE.Vector3(2, 0.5, 2)),
      new THREE.Box3(new THREE.Vector3(-5, -0.2, 5), new THREE.Vector3(5, 0.2, 5)),
    ]

    // The gathered world counts the shared position and index arrays ONCE (plus the two
    // distinct trees' buffers, plus each mesh's float64 matrix), not once per mesh.
    const gather = worldMeshesOf([a, b])
    expect(gather.meshes).toHaveLength(2)
    expect(gather.arrays).toHaveLength(2) // one position, one index (shared)
    expect(gather.trees).toHaveLength(2) // one per geometry
    const treeBytes = gather.trees.reduce((n, t) => n + t.roots.reduce((s, r) => s + r.byteLength, 0) + (t.indirectBuffer?.byteLength ?? 0), 0)
    expect(gather.bytes).toBe(positions.byteLength + indices.byteLength + treeBytes + 2 * 16 * 8)
    // The old per-mesh counting would have quadrupled the shared buffers (the Streets 310 GB).
    const perMesh = gather.meshes.length * (positions.byteLength + indices.byteLength) + treeBytes + 2 * 16 * 8
    expect(gather.bytes).toBeLessThan(perMesh)

    // The worker rebuilds them sharing the one array (the gather is exactly what the bakery
    // would send: the tables, then the meshes). The two meshes have distinct trees (one per
    // geometry, `indexSurfaces`), so they get distinct geometries, each with its own tree, but
    // BOTH read the SAME position and index arrays by reference, as on the main thread.
    const world = worldSource(gather.arrays, gather.trees, gather.meshes)
    expect(world.meshes[1].geometry).not.toBe(world.meshes[0].geometry)
    expect((world.meshes[1].geometry.getAttribute('position') as THREE.BufferAttribute).array).toBe(positions)
    expect((world.meshes[1].geometry.getIndex() as THREE.BufferAttribute).array).toBe(indices)
    expect((world.meshes[0].geometry.getAttribute('position') as THREE.BufferAttribute).array).toBe(positions)
    expect((world.meshes[0].geometry.getIndex() as THREE.BufferAttribute).array).toBe(indices)
    for (const box of boxes) {
      expect(Array.from(world.source.trianglesIn(box))).toEqual(Array.from(source.trianglesIn(box)))
    }

    // And the whole worker path (WorkerBaker, tables then meshes) bakes the same death as the
    // main thread, for several bodies' worth of patches (the request path and the worker path
    // agree to the bit; the worker path posts no patch).
    for (const matrix of [null, new THREE.Matrix4().makeTranslation(0.3, 0, -0.2)]) {
      const c = new THREE.Mesh(geoA)
      if (matrix) {
        c.matrix.copy(matrix)
        c.matrixAutoUpdate = false
      }
      c.updateMatrixWorld(true)
      const s = start('blast', new MeshTriangleSource([a, b, c]))
      const seed = seedOf(s)
      if (!seed) throw new Error('no seed')
      const main = RagdollJob.fromSeed(seed, new MeshTriangleSource([a, b, c])).advance(Infinity)
      if (!main) throw new Error('main bake failed')
      const out: WorkerOutMessage[] = []
      const baker = new WorkerBaker((msg) => { out.push(msg) })
      const byWorld = runWorldPath(baker, s, worldMeshesOf([a, b, c]), out)
      expect(out.filter((msg) => msg.type === 'patch')).toHaveLength(0)
      sameBake(byWorld, main)
    }
  })

  it('worldSource reads the same triangles, in the same order, as the main thread', () => {
    const a = floorMesh(0)
    const b = floorMesh(0.01, new THREE.Matrix4().makeTranslation(3, 0, -1))
    const source = new MeshTriangleSource([a, b])
    const boxes = [
      new THREE.Box3(new THREE.Vector3(-1.2, -0.8, -1.2), new THREE.Vector3(1.2, 0.8, 1.2)),
      new THREE.Box3(new THREE.Vector3(-0.2, -0.3, -0.2), new THREE.Vector3(2.4, 0.3, 0.4)),
      new THREE.Box3(new THREE.Vector3(-3, -0.5, 2), new THREE.Vector3(3, 0.5, 5)),
    ]
    const gather = worldMeshesOf([a, b])
    const world = worldSource(gather.arrays, gather.trees, gather.meshes)
    const wsrc = world.source
    for (const box of boxes) {
      expect(Array.from(wsrc.trianglesIn(box))).toEqual(Array.from(source.trianglesIn(box)))
    }
    // Re-applying new matrices changes what the worker reads, exactly as the main thread would.
    const newB = new THREE.Matrix4().makeTranslation(0, 0.3, 0)
    applyWorldMatrices(world, [{ i: 1, m: [...newB.elements] }])
    // Mesh 0 stays at its snapshot; a later bake with nothing moved puts mesh 1 back too.
    const bNow = floorMesh(0.01, newB)
    const sourceNow = new MeshTriangleSource([a, bNow])
    const box = new THREE.Box3(new THREE.Vector3(-1.2, -0.8, -1.2), new THREE.Vector3(1.2, 0.8, 1.2))
    expect(Array.from(wsrc.trianglesIn(box))).toEqual(Array.from(sourceNow.trianglesIn(box)))
    applyWorldMatrices(world, undefined)
    expect(Array.from(wsrc.trianglesIn(box))).toEqual(Array.from(source.trianglesIn(box)))
  })

  it('keep reads the position array directly, with the same floats as Vector3.applyMatrix4', () => {
    // A rotated + translated floor: `keep`'s world-space output must be the attribute's own
    // floats through `applyMatrix4`, per vertex.
    const m = floorMesh(0, new THREE.Matrix4().makeTranslation(0.6, 0.05, -0.4).multiply(new THREE.Matrix4().makeRotationX(0.21).multiply(new THREE.Matrix4().makeRotationY(0.42))))
    const source = new MeshTriangleSource([m])
    // A box around every vertex's world position: `trianglesIn`'s filter is conservative (a
    // triangle is kept when its LOCAL bounding box touches the inverse-transformed query box),
    // so the world box of all vertices is the smallest box that keeps every triangle.
    const box = new THREE.Box3()
    const posAttr = m.geometry.attributes.position as THREE.BufferAttribute
    const pv = new THREE.Vector3()
    for (let i = 0; i < posAttr.count; i++) pv.fromBufferAttribute(posAttr, i).applyMatrix4(m.matrixWorld), box.expandByPoint(pv)
    const tris = source.trianglesIn(box)
    expect(tris.length).toBeGreaterThan(0)
    const pos = m.geometry.attributes.position as THREE.BufferAttribute
    const idx = m.geometry.index!.array as Uint16Array
    // Expected world-space coordinates, `applyMatrix4` straight off the attribute (the
    // reference), rounded to the float32 that `trianglesIn` actually stores in its out array.
    const expected: number[] = []
    const v = new THREE.Vector3()
    const f32 = new Float32Array(1)
    for (let i = 0; i < idx.length; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld)
      for (const c of [v.x, v.y, v.z]) {
        f32[0] = c
        expected.push(f32[0])
      }
    }
    // The kept triangles are a subset of the mesh's, in index order: walk both, each kept
    // triangle equal (to the bit) to its expected world-space floats.
    let k = 0
    for (let t = 0; t < idx.length / 3 && k + 9 <= tris.length; t++) {
      const tri = [0, 1, 2].map((j) => {
        const vi = idx[3 * t + j]
        return [expected[vi * 3], expected[vi * 3 + 1], expected[vi * 3 + 2]]
      }).flat()
      const isThis = tris[k] === tri[0] && tris[k + 1] === tri[1] && tris[k + 2] === tri[2]
        && tris[k + 3] === tri[3] && tris[k + 4] === tri[4] && tris[k + 5] === tri[5]
        && tris[k + 6] === tri[6] && tris[k + 7] === tri[7] && tris[k + 8] === tri[8]
      if (isThis) k += 9
    }
    expect(k).toBe(tris.length)
  })

  it('movedMatrices names only the meshes that left the snapshot, by their sent index', () => {
    const a = floorMesh(0)
    const b = floorMesh(0.01, new THREE.Matrix4().makeTranslation(3, 0, -1))
    const { meshes, sources } = worldMeshesOf([a, b])
    expect(movedMatrices(sources, meshes)).toBeNull()
    b.matrixWorld.makeTranslation(3, 0.5, -1)
    const moved = movedMatrices(sources, meshes)
    expect(moved?.map((x) => x.i)).toEqual([1])
    expect(moved?.[0].m).toEqual([...b.matrixWorld.elements])
  })})
