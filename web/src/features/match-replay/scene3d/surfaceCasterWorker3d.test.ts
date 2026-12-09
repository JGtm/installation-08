// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { afterEach, describe, expect, it } from 'vitest'

import { SurfaceCaster } from './surfaceCaster3d'
import type { BuildAnswer, BuildRequest, CasterWorkerIn, CasterWorkerOut } from './surfaceCasterWorker3d'
import { buildTree, CasterWorld, onCasterBuildMessage, onCasterMessage } from './surfaceCasterWorker3d'

/** A 2 x 2 floor quad at height y, centered on (x, z), its face up. */
function floor(x: number, y: number, z: number, tree = false): THREE.Mesh {
  const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
  if (tree) g.boundsTree = new MeshBVH(g)
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
  m.position.set(x, y, z)
  m.updateMatrixWorld(true)
  return m
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Every mesh's triangles in world space. */
function worldTriangles(meshes: THREE.Mesh[]): THREE.Triangle[] {
  const out: THREE.Triangle[] = []
  for (const m of meshes) {
    const pos = m.geometry.getAttribute('position')
    const index = m.geometry.getIndex()
    const count = index ? index.count : pos.count
    const at = (n: number) => new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(n) : n).applyMatrix4(m.matrixWorld)
    for (let n = 0; n < count; n += 3) out.push(new THREE.Triangle(at(n), at(n + 1), at(n + 2)))
  }
  return out
}

/** The reference: the nearest distance along the ray within `length`, either face. */
function bruteDistance(triangles: THREE.Triangle[], from: THREE.Vector3, dir: THREE.Vector3, length: number): number | null {
  const ray = new THREE.Ray(from, dir)
  const p = new THREE.Vector3()
  let best: number | null = null
  for (const t of triangles) {
    if (!ray.intersectTriangle(t.a, t.b, t.c, false, p)) continue
    const d = p.distanceTo(from)
    if (d > length || (best !== null && d >= best)) continue
    best = d
  }
  return best
}

/** The cubes a caster has listed (the test reads their trees and pending state through it). */
type CasterInternals = { cubes: Map<string, { level: number; i: number; j: number; k: number; tree: MeshBVH | null | undefined; pending: boolean; split: boolean }> }
function cubesOf(caster: SurfaceCaster): CasterInternals['cubes'] {
  return (caster as unknown as CasterInternals).cubes
}

/**
 * A fake worker on the real one's pattern: it runs the worker's own build (the module's
 * `onCasterBuildMessage`, the same `buildTree` the worker thread runs), synchronously, and posts the
 * same answer (the tree serialized with its index, and the positions the worker built from). Its
 * `postMessage` transfers the request's arrays (neutering them on the "main thread", as the real
 * worker's transfer does). Cast as `Worker` (the caster's `postMessage` is the real one's shape, a
 * superset of the fake's `Transferable[]`).
 */
function fakeWorker(): Worker {
  let onmessage: ((e: MessageEvent<BuildRequest>) => void) | null = null
  return {
    postMessage(req: BuildRequest, transfer: Transferable[] = []) {
      for (const t of transfer) Object.defineProperty(t, 'byteLength', { value: 0, configurable: true })
      onCasterBuildMessage({ data: req } as MessageEvent<BuildRequest>, (a) => { onmessage?.({ data: a } as unknown as MessageEvent<BuildRequest>) })
    },
    set onmessage(f: ((e: MessageEvent<BuildRequest>) => void) | null) { onmessage = f },
    get onmessage() { return onmessage },
    onerror: null,
    terminate(): void {},
  } as Worker
}

describe('SurfaceCaster worker builds', () => {
  afterEach(() => {
    delete window.__it3dCasterWorkerFactory
    delete window.__it3dCasterWorker
  })

  it('dispose terminates the worker and drops its handler (a running worker kept its caster and meshes alive)', () => {
    let made: Worker | null = null
    let terminated = 0
    window.__it3dCasterWorkerFactory = () => {
      const w = fakeWorker()
      w.terminate = () => { terminated++ }
      made = w
      return w
    }
    const realWorker = (globalThis as Record<string, unknown>)['Worker']
    ;(globalThis as Record<string, unknown>)['Worker'] = class Worker {}
    try {
      const caster = new SurfaceCaster([floor(1, 0.5, 1, true)], 1e9)
      caster.warm(new THREE.Vector3(1, 1, 1), 0.5, performance.now() + 1e6)
      expect(made).not.toBeNull()
      expect(caster.stats.workerBuilds).toBeGreaterThan(0)
      caster.dispose()
      expect(terminated).toBe(1)
      expect(made!.onmessage).toBeNull()
      expect(cubesOf(caster).size).toBe(0)
      // A cast through a disposed caster still answers, on the main thread, without a new worker.
      expect(caster.cast(new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, -1, 0), 0.6)?.point.y).toBeCloseTo(0.5, 6)
      expect(terminated).toBe(1)
    } finally {
      ;(globalThis as Record<string, unknown>)['Worker'] = realWorker
    }
  })

  it('the worker build is the same tree as the main-thread one (many rays, the serialized roots byte for byte)', () => {
    window.__it3dCasterWorkerFactory = fakeWorker
    const rand = mulberry32(0xb100)
    const meshes: THREE.Mesh[] = []
    const add = (g: THREE.BufferGeometry, pos: [number, number, number], rot: [number, number, number]) => {
      g.boundsTree = new MeshBVH(g)
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
      m.position.set(...pos)
      m.rotation.set(...rot)
      m.updateMatrixWorld(true)
      meshes.push(m)
    }
    add(new THREE.BoxGeometry(3, 1, 2), [2, 0.5, 1], [0, 0.3, 0])
    add(new THREE.PlaneGeometry(4, 4, 6, 6).rotateX(-Math.PI / 2), [0, -0.5, 0], [0, 0, 0])
    add(new THREE.SphereGeometry(1.2, 12, 8), [-1, 2.5, 3.5], [0, 0, 0])
    const triangles = worldTriangles(meshes)

    // The worker's caster (the fake worker runs the same build function, synchronously): its cubes
    // build through the worker's path (the gather posted, the answer deserialized). jsdom has no
    // `Worker`; the test's stub stands in for it (the factory's fake worker is the one that runs
    // the builds in place).
    const realWorker = (globalThis as Record<string, unknown>)['Worker']
    ;(globalThis as Record<string, unknown>)['Worker'] = class Worker {}
    const worker = new SurfaceCaster(meshes, 1e9)
    worker.warm(new THREE.Vector3(1, 1, 1), 8, performance.now() + 1e6)
    ;(globalThis as Record<string, unknown>)['Worker'] = realWorker
    expect(worker.stats.workerBuilds).toBeGreaterThan(0)

    // The main-thread caster (no worker: the switch off): the same cubes, the same gather, the
    // tree built on the main thread (as before).
    window.__it3dCasterWorker = false
    const main = new SurfaceCaster(meshes, 1e9)
    main.warm(new THREE.Vector3(1, 1, 1), 8, performance.now() + 1e6)
    expect(main.stats.workerBuilds).toBe(0)

    // The cubes: the same ones (the gather is deterministic), and the trees byte for byte (the
    // serialized roots: the worker's answer and the main-thread build's are the same tree).
    const wcubes = cubesOf(worker)
    const mcubes = cubesOf(main)
    expect([...wcubes.keys()].sort()).toEqual([...mcubes.keys()].sort())
    let compared = 0
    for (const [key, wc] of wcubes) {
      const mc = mcubes.get(key)!
      expect(wc.split).toBe(mc.split)
      if (wc.tree === null) { expect(mc.tree).toBeNull(); continue }
      if (mc.tree === null || mc.tree === undefined) throw new Error(`cube ${key} not built on the main thread`)
      if (wc.tree === undefined) throw new Error(`cube ${key} not built`)
      // The same triangle count (the gather is the same, 9 floats a triangle).
      expect(wc.tree.geometry.getAttribute('position').count).toBe(mc.tree.geometry.getAttribute('position').count)
      // The roots, byte for byte (the tree's shape: the same build on the same triangles).
      const wroots = (wc.tree as unknown as { _roots: ArrayBuffer[] })._roots
      const mroots = (mc.tree as unknown as { _roots: ArrayBuffer[] })._roots
      expect(wroots.length).toBe(mroots.length)
      for (let r = 0; r < wroots.length; r++) {
        expect(wroots[r].byteLength).toBe(mroots[r].byteLength)
        expect(Array.from(new Uint8Array(wroots[r]))).toEqual(Array.from(new Uint8Array(mroots[r])))
      }
      compared++
    }
    expect(compared).toBeGreaterThan(0)

    // And the hits: many rays, the worker's caster and the main-thread's caster agree (and with the
    // brute force over every triangle). The rays are aimed at the meshes (the targets), so most
    // hit (the scene's meshes are small and far apart; a random ray from a random point misses most).
    const targets = meshes.map((m) => new THREE.Box3().setFromObject(m))
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let hits = 0
    for (let n = 0; n < 200; n++) {
      from.set(rand() * 12 - 6, rand() * 6 - 2, rand() * 12 - 6)
      if (n % 2 === 0) {
        const b = targets[n % targets.length]
        const to = new THREE.Vector3(b.min.x + rand() * (b.max.x - b.min.x), b.min.y + rand() * (b.max.y - b.min.y), b.min.z + rand() * (b.max.z - b.min.z))
        dir.subVectors(to, from).normalize()
      } else {
        dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      }
      const length = 0.5 + rand() * 20
      const want = bruteDistance(triangles, from, dir, length)
      const gw = worker.cast(from, dir, length)
      const gm = main.cast(from, dir, length)
      if (want === null) {
        expect(gw).toBeNull()
        expect(gm).toBeNull()
        continue
      }
      expect(gw).not.toBeNull()
      expect(gm).not.toBeNull()
      expect(gw!.point.distanceTo(from)).toBeCloseTo(want, 4)
      expect(gw!.point.distanceTo(gm!.point)).toBeLessThan(1e-6)
      expect(gw!.normal.dot(gm!.normal)).toBeGreaterThan(1 - 1e-6)
      hits++
    }
    expect(hits).toBeGreaterThan(50)
  })

  it('a cube builds once, stays pending while its build is in flight, and casts through its candidates meanwhile', () => {
    let pending: BuildRequest | null = null
    window.__it3dCasterWorkerFactory = () => {
      return {
        postMessage(req: BuildRequest, transfer: Transferable[] = []) {
          for (const t of transfer) Object.defineProperty(t, 'byteLength', { value: 0, configurable: true })
          pending = req
        },
        onmessage: null,
        onerror: null,
        terminate(): void {},
      } as Worker
    }
    // jsdom has no `Worker`; the test's stub stands in for it (the factory's fake worker is the
    // one that runs the builds in place).
    const realWorker = (globalThis as Record<string, unknown>)['Worker']
    ;(globalThis as Record<string, unknown>)['Worker'] = class Worker {}
    const wall = floor(1, 0.5, 1, true)
    const caster = new SurfaceCaster([wall], 1e9)
    // Cast to the cube that holds the wall: it lists and starts the build (pending until answered).
    caster.cast(new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, -1, 0), 1)
    // The build is in flight: the cube is pending (its tree not there yet), and the cast went
    // through the wall's own tree (the candidate's), the same hit the built tree would give.
    expect(pending).not.toBeNull()
    const cube = [...cubesOf(caster).values()][0]
    expect(cube.pending).toBe(true)
    expect(cube.tree).toBeUndefined()
    const pendingHit = caster.cast(new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, -1, 0), 1)
    expect(pendingHit?.point.y).toBeCloseTo(0.5, 6)
    // The stats: one build (the gather's, the main thread's cost), none through the worker yet.
    expect(caster.stats.built).toBe(1)
    expect(caster.stats.workerBuilds).toBe(0)
    expect(caster.stats.workerMs).toBe(0)
    // The worker's build is the same one the caster does (the module's `buildTree`): answer it with
    // its tree (serialized with its index, and the positions the worker built from).
    const req = pending!
    const { tree, geometry } = buildTree(req.positions)
    const serialized = MeshBVH.serialize(tree)
    ;(caster as unknown as { onWorkerBuild(a: BuildAnswer): void }).onWorkerBuild({ id: req.id, error: null, serialized, positions: (geometry.getAttribute('position').array as Float32Array).buffer })
    expect(cube.pending).toBe(false)
    expect(cube.tree).toBeDefined()
    expect(caster.stats.workerBuilds).toBe(1)
    expect(caster.stats.workerMs).toBeGreaterThanOrEqual(0)
    // A second cast to the same cube builds it not again (its tree is there): the same hit.
    const builtHit = caster.cast(new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, -1, 0), 1)
    expect(builtHit?.point.y).toBeCloseTo(0.5, 6)
    expect(caster.stats.built).toBe(1)
    ;(globalThis as Record<string, unknown>)['Worker'] = realWorker
  })

  /**
   * A fake worker holding the caster's world: the worker's own message handler (`onCasterMessage`
   * over a `CasterWorld`), run in place. `held`: requests wait in `queue` until the test flushes them.
   */
  function worldWorker(held = false): { worker: Worker; posted: CasterWorkerIn[]; flush(): void } {
    const world = new CasterWorld()
    const posted: CasterWorkerIn[] = []
    const queue: CasterWorkerIn[] = []
    let onmessage: ((e: MessageEvent<CasterWorkerOut>) => void) | null = null
    const run = (msg: CasterWorkerIn) => onCasterMessage(world, msg, (a) => { onmessage?.({ data: a } as MessageEvent<CasterWorkerOut>) })
    const worker = {
      postMessage(sent: CasterWorkerIn) {
        // What a real post delivers: a structured clone (it throws on anything a worker cannot take).
        const msg = structuredClone(sent)
        posted.push(msg)
        if (held && msg.type === 'cubes') queue.push(msg)
        else run(msg)
      },
      set onmessage(f: ((e: MessageEvent<CasterWorkerOut>) => void) | null) { onmessage = f },
      get onmessage() { return onmessage },
      onerror: null,
      terminate(): void {},
    } as unknown as Worker
    return { worker, posted, flush: () => { for (const m of queue.splice(0)) run(m) } }
  }

  /** The scene the worker-build test casts against: a turned box, a floor and a sphere. */
  function scene(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = []
    const add = (g: THREE.BufferGeometry, pos: [number, number, number], rot: [number, number, number]) => {
      g.boundsTree = new MeshBVH(g)
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
      m.position.set(...pos)
      m.rotation.set(...rot)
      m.updateMatrixWorld(true)
      meshes.push(m)
    }
    add(new THREE.BoxGeometry(3, 1, 2), [2, 0.5, 1], [0, 0.3, 0])
    add(new THREE.PlaneGeometry(4, 4, 6, 6).rotateX(-Math.PI / 2), [0, -0.5, 0], [0, 0, 0])
    add(new THREE.SphereGeometry(1.2, 12, 8), [-1, 2.5, 3.5], [0, 0, 0])
    return meshes
  }

  const withWorkerStub = <T>(f: () => T): T => {
    const realWorker = (globalThis as Record<string, unknown>)['Worker']
    ;(globalThis as Record<string, unknown>)['Worker'] = class Worker {}
    try {
      return f()
    } finally {
      ;(globalThis as Record<string, unknown>)['Worker'] = realWorker
    }
  }

  it('with the world on the worker, warm lists, gathers and builds there: the same cubes and trees as the main thread, byte for byte, and the same hits', () => {
    const meshes = scene()
    const { worker, posted } = worldWorker()
    window.__it3dCasterWorkerFactory = () => worker
    const shared = withWorkerStub(() => {
      const c = new SurfaceCaster(meshes, 1e9)
      c.shareWorld((f) => f())
      c.warm(new THREE.Vector3(1, 1, 1), 8, performance.now() + 1e6)
      return c
    })
    // The world went (each array and tree once, then the meshes), then ONE cubes request, and the
    // main thread gathered nothing (no build charged to it).
    expect(posted.filter((m) => m.type === 'worldMeshes')).toHaveLength(1)
    // Every array and tree of the small world in one slice, not one message each.
    expect(posted.filter((m) => m.type === 'worldEntries')).toHaveLength(1)
    expect(shared.stats.worldState).toBe('ready')
    expect(posted.filter((m) => m.type === 'cubes')).toHaveLength(1)
    expect(shared.stats.built).toBe(0)
    expect(shared.stats.worldCubes).toBeGreaterThan(0)
    expect(shared.stats.worldBytes).toBeGreaterThan(0)

    window.__it3dCasterWorker = false
    const main = new SurfaceCaster(meshes, 1e9)
    main.warm(new THREE.Vector3(1, 1, 1), 8, performance.now() + 1e6)
    expect(main.stats.built).toBeGreaterThan(0)

    const wcubes = cubesOf(shared)
    const mcubes = cubesOf(main)
    expect([...wcubes.keys()].sort()).toEqual([...mcubes.keys()].sort())
    let compared = 0
    for (const [key, wc] of wcubes) {
      const mc = mcubes.get(key)!
      expect(wc.split).toBe(mc.split)
      expect(wc.pending).toBe(false)
      if (wc.tree === null) { expect(mc.tree).toBeNull(); continue }
      if (wc.split) continue
      if (!wc.tree || !mc.tree) throw new Error(`cube ${key} not built`)
      expect(Array.from(wc.tree.geometry.getAttribute('position').array)).toEqual(Array.from(mc.tree.geometry.getAttribute('position').array))
      const wroots = (wc.tree as unknown as { _roots: ArrayBuffer[] })._roots
      const mroots = (mc.tree as unknown as { _roots: ArrayBuffer[] })._roots
      expect(wroots.map((r) => Array.from(new Uint8Array(r)))).toEqual(mroots.map((r) => Array.from(new Uint8Array(r))))
      compared++
    }
    expect(compared).toBeGreaterThan(0)

    const triangles = worldTriangles(meshes)
    const rand = mulberry32(0xc0de)
    const targets = meshes.map((m) => new THREE.Box3().setFromObject(m))
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let hits = 0
    for (let n = 0; n < 200; n++) {
      from.set(rand() * 12 - 6, rand() * 6 - 2, rand() * 12 - 6)
      if (n % 2 === 0) {
        const b = targets[n % targets.length]
        dir.set(b.min.x + rand() * (b.max.x - b.min.x), b.min.y + rand() * (b.max.y - b.min.y), b.min.z + rand() * (b.max.z - b.min.z)).sub(from).normalize()
      } else dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      const length = 0.5 + rand() * 20
      const want = bruteDistance(triangles, from, dir, length)
      const gw = shared.cast(from, dir, length)
      const gm = main.cast(from, dir, length)
      if (want === null) {
        expect(gw).toBeNull()
        continue
      }
      expect(gw!.point.distanceTo(from)).toBeCloseTo(want, 4)
      expect(gw!.point.distanceTo(gm!.point)).toBeLessThan(1e-6)
      hits++
    }
    expect(hits).toBeGreaterThan(20)
  })

  it('a cast\'s build goes to the world: the cube is pending (cast through its candidates) until the worker\'s cubes come back', () => {
    const wall = floor(1, 0.5, 1, true)
    const { worker, posted, flush } = worldWorker(true)
    window.__it3dCasterWorkerFactory = () => worker
    withWorkerStub(() => {
      const caster = new SurfaceCaster([wall], 1e9)
      caster.shareWorld((f) => f())
      const down = new THREE.Vector3(0, -1, 0)
      expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 1)?.point.y).toBeCloseTo(0.5, 6)
      const asked = posted.filter((m): m is Extract<CasterWorkerIn, { type: 'cubes' }> => m.type === 'cubes')
      expect(asked).toHaveLength(1)
      expect(asked[0].items[0]).toMatchObject({ level: 0, own: true, among: [0] })
      const cube = [...cubesOf(caster).values()][0]
      expect(cube.pending).toBe(true)
      expect(caster.stats.built).toBe(0)
      // Pending: the same hit through the wall's own tree, and no second request.
      expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 1)?.point.y).toBeCloseTo(0.5, 6)
      expect(posted.filter((m) => m.type === 'cubes')).toHaveLength(1)
      flush()
      expect(cube.pending).toBe(false)
      expect(cube.tree).toBeTruthy()
      expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 1)?.point.y).toBeCloseTo(0.5, 6)
    })
  })

  it('a mesh moved after the world was sent is gathered on the main thread (the worker holds its sent pose)', () => {
    const still = floor(1, 0.5, 1, true)
    const moving = floor(5, 0.5, 1, true)
    const { worker, posted } = worldWorker()
    window.__it3dCasterWorkerFactory = () => worker
    withWorkerStub(() => {
      const caster = new SurfaceCaster([still, moving], 1e9)
      caster.shareWorld((f) => f())
      moving.position.y = 1.5
      moving.updateMatrixWorld(true)
      const down = new THREE.Vector3(0, -1, 0)
      // The moved mesh's cube lists it at its pose now, and builds here.
      expect(caster.cast(new THREE.Vector3(5, 2, 1), down, 1)?.point.y).toBeCloseTo(1.5, 6)
      expect(caster.stats.built).toBe(1)
      expect(posted.filter((m) => m.type === 'cubes')).toHaveLength(0)
      // The still one's goes to the worker.
      expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 1)?.point.y).toBeCloseTo(0.5, 6)
      expect(posted.filter((m) => m.type === 'cubes')).toHaveLength(1)
    })
  })

  it('a world over the cap or a mesh left out of it is never sent: the gathers stay on the main thread', () => {
    const { worker, posted } = worldWorker()
    window.__it3dCasterWorkerFactory = () => worker
    withWorkerStub(() => {
      const noIndex = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3)), new THREE.MeshBasicMaterial())
      const caster = new SurfaceCaster([floor(1, 0.5, 1, true), noIndex], 1e9)
      caster.shareWorld((f) => f())
      expect(posted).toHaveLength(0)
      expect(caster.stats.worldState).toBe('refused: 1 meshes without an index or a 3D position')
      caster.warm(new THREE.Vector3(1, 1, 1), 0.5, performance.now() + 1e6)
      expect(caster.stats.built).toBeGreaterThan(0)
    })
  })

  it('a build whose worker answers with an error rebuilds on the main thread, and the caster stays on it', () => {
    let pending: BuildRequest | null = null
    window.__it3dCasterWorkerFactory = () => {
      return {
        postMessage(req: BuildRequest, transfer: Transferable[] = []) {
          for (const t of transfer) Object.defineProperty(t, 'byteLength', { value: 0, configurable: true })
          pending = req
        },
        onmessage: null,
        onerror: null,
        terminate(): void {},
      } as Worker
    }
    // jsdom has no `Worker`; the test's stub stands in for it (the factory's fake worker is the
    // one that runs the builds in place).
    const realWorker = (globalThis as Record<string, unknown>)['Worker']
    ;(globalThis as Record<string, unknown>)['Worker'] = class Worker {}
    const wall = floor(1, 0.5, 1, true)
    const caster = new SurfaceCaster([wall], 1e9)
    caster.cast(new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, -1, 0), 1)
    expect(pending).not.toBeNull()
    // The worker's error: the caster goes back on the main thread for good (the cube rebuilds there).
    const req = pending!
    ;(caster as unknown as { onWorkerBuild(a: BuildAnswer): void }).onWorkerBuild({ id: req.id, error: 'boom', serialized: null, positions: new ArrayBuffer(0) })
    const cube = [...cubesOf(caster).values()][0]
    expect(cube.pending).toBe(false)
    expect(cube.tree).toBeDefined()
    expect(caster.stats.workerBuilds).toBe(0)
    // The hit is the same (the tree, though the worker's build failed, is the main thread's now).
    const hit = caster.cast(new THREE.Vector3(1, 1, 1), new THREE.Vector3(0, -1, 0), 1)
    expect(hit?.point.y).toBeCloseTo(0.5, 6)
    // The next build is on the main thread (the worker is gone): a second cube, the same hit.
    const wall2 = floor(3, 0.5, 1, true)
    const caster2 = new SurfaceCaster([wall, wall2], 1e9)
    caster2.cast(new THREE.Vector3(3, 1, 1), new THREE.Vector3(0, -1, 0), 1)
    expect(caster2.stats.workerBuilds).toBe(0)
    ;(globalThis as Record<string, unknown>)['Worker'] = realWorker
  })
})
