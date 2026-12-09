// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { BUILD_MS, CELL, SIGHT_SHARE, SurfaceCaster } from './surfaceCaster3d'
import type { BuildRequest } from './surfaceCasterWorker3d'
import { onCasterBuildMessage } from './surfaceCasterWorker3d'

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

/** The reference: the nearest triangle along the ray within `length`, either face, with its world normal. */
function bruteCast(triangles: THREE.Triangle[], from: THREE.Vector3, dir: THREE.Vector3, length: number) {
  const ray = new THREE.Ray(from, dir)
  const p = new THREE.Vector3()
  let best: { distance: number; point: THREE.Vector3; normal: THREE.Vector3 } | null = null
  for (const t of triangles) {
    if (!ray.intersectTriangle(t.a, t.b, t.c, false, p)) continue
    const d = p.distanceTo(from)
    if (d > length || (best && d >= best.distance)) continue
    best = { distance: d, point: p.clone(), normal: t.getNormal(new THREE.Vector3()) }
  }
  return best
}

describe('SurfaceCaster', () => {
  const down = new THREE.Vector3(0, -1, 0)

  it('finds the nearest surface along a short ray, with its world normal, through a mesh tree or without one', () => {
    for (const tree of [false, true]) {
      const caster = new SurfaceCaster([floor(1, 0.5, 1, tree), floor(1, -0.5, 1, tree)])
      const hit = caster.cast(new THREE.Vector3(1, 1, 1), down, 2)
      expect(hit?.point.y).toBeCloseTo(0.5, 6)
      expect(Math.abs(hit?.normal.y ?? 0)).toBeCloseTo(1, 6)
    }
  })

  it('misses beyond the length and where no triangle is', () => {
    const caster = new SurfaceCaster([floor(1, 0.5, 1)])
    expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 0.4)).toBeNull()
    expect(caster.cast(new THREE.Vector3(5, 1, 1), down, 2)).toBeNull()
  })

  it('hits a surface on the far side of a cell edge, and builds each cell once', () => {
    // The floor straddles the y = 0 cell boundary's neighbor: from just above the edge, down across it.
    const caster = new SurfaceCaster([floor(1, -0.2, 1, true)])
    expect(caster.cast(new THREE.Vector3(1, 0.3, 1), down, 1)?.point.y).toBeCloseTo(-0.2, 6)
    const cells = caster.cellCount
    caster.cast(new THREE.Vector3(1.1, 0.3, 1.1), down, 1)
    expect(caster.cellCount).toBe(cells)
    expect(CELL).toBeGreaterThan(1)
  })

  it('over its byte cap drops the tree cast longest ago, hits the same and builds it again', () => {
    const far = 1 + 5 * CELL
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true), floor(far, 0.5, 1, true)], BUILD_MS, 1)
    expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 2)?.point.y).toBeCloseTo(0.5, 6)
    SurfaceCaster.beginFrame()
    expect(caster.cast(new THREE.Vector3(far, 1, 1), down, 2)?.point.y).toBeCloseTo(0.5, 6)
    expect(caster.stats.evicted).toBeGreaterThan(0)
    const built = caster.stats.built
    SurfaceCaster.beginFrame()
    // The first cube's tree is gone: the same hit, and it is built again.
    expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 2)?.point.y).toBeCloseTo(0.5, 6)
    expect(caster.stats.built).toBeGreaterThan(built)
    // What stays built is the cube the last cast visited.
    expect(caster.stats.treeBytes).toBeGreaterThan(0)
  })

  it('warms the cells around a point nearest first, within its time, and casts find them built', () => {
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true)])
    caster.warm(new THREE.Vector3(1, 1, 1), 0.5, performance.now() - 1)
    expect(caster.cellCount).toBe(0)
    caster.warm(new THREE.Vector3(1, 1, 1), 0.5, performance.now() + 1000)
    const warmed = caster.cellCount
    expect(warmed).toBeGreaterThan(0)
    expect(caster.cast(new THREE.Vector3(1, 1, 1), down, 0.6)?.point.y).toBeCloseTo(0.5, 6)
    expect(caster.cellCount).toBe(warmed)
  })

  it('a quiet frame warms nothing; the next frame warms as before', () => {
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true)])
    SurfaceCaster.beginFrame(true)
    caster.warm(new THREE.Vector3(1, 1, 1), 0.5, performance.now() + 1000)
    expect(caster.cellCount).toBe(0)
    SurfaceCaster.beginFrame()
    caster.warm(new THREE.Vector3(1, 1, 1), 0.5, performance.now() + 1000)
    expect(caster.cellCount).toBeGreaterThan(0)
  })

  it('casts through the listed meshes while a cell is not built, rotated or not', () => {
    const wall = floor(1, 1, 1, true)
    wall.rotation.z = Math.PI / 2
    wall.updateMatrixWorld(true)
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true), wall], 0)
    const hit = caster.cast(new THREE.Vector3(1.2, 0.9, 1), down, 1)
    expect(hit?.point.y).toBeCloseTo(0.5, 6)
    expect(Math.abs(hit?.normal.y ?? 0)).toBeCloseTo(1, 6)
    const side = caster.cast(new THREE.Vector3(0.5, 1, 1), new THREE.Vector3(1, 0, 0), 1)
    expect(side?.point.x).toBeCloseTo(1, 6)
    expect(Math.abs(side?.normal.x ?? 0)).toBeCloseTo(1, 6)
    expect(caster.stats.built).toBe(0)
    expect(caster.stats.meshCasts).toBeGreaterThan(0)
  })

  it('splits a cube too dense for one tree and still finds the nearest surface through its halves', () => {
    // A 2 x 2 floor of 20,000 triangles (over the cap of one tree), and a plain floor above it.
    const dense = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8, 100, 100).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial())
    dense.geometry.boundsTree = new MeshBVH(dense.geometry)
    dense.position.set(1, 0.2, 1)
    dense.updateMatrixWorld(true)
    const caster = new SurfaceCaster([dense, floor(1, 1.5, 1, true)])
    caster.warm(new THREE.Vector3(1, 0.5, 1), 0.1, performance.now() + 5000)
    expect(caster.stats.split).toBeGreaterThan(0)
    expect(caster.cast(new THREE.Vector3(0.7, 1, 1.3), down, 2)?.point.y).toBeCloseTo(0.2, 6)
    expect(caster.cast(new THREE.Vector3(0.7, 1.8, 1.3), down, 2)?.point.y).toBeCloseTo(1.5, 6)
  })

  it('walks only the cubes the ray crosses, not the cubes of its box', () => {
    const caster = new SurfaceCaster([floor(1, -20, 1, true)])
    const dir = new THREE.Vector3(1, 1, 1).normalize()
    expect(caster.cast(new THREE.Vector3(0.1, 0.3, 0.7), dir, 40)).toBeNull()
    // About 40 / CELL crossings per axis: a few dozen cubes, where the ray's box holds thousands.
    expect(caster.stats.frame.maxCubesPerCast).toBeLessThan(3 * (40 / CELL + 2))
    expect(caster.stats.frame.maxCubesPerCast).toBeGreaterThan(40 / CELL)
  })

  it('a sight cast on the old path (sightLists off) lists and builds no cube, and hits what a plain cast hits', () => {
    const wall = floor(6, 1, 1, true)
    wall.rotation.z = Math.PI / 2
    wall.updateMatrixWorld(true)
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true), wall])
    const from = new THREE.Vector3(-10, 1, 1)
    const dir = new THREE.Vector3(1, 0, 0)
    SurfaceCaster.sightLists = false
    try {
      const seen = caster.cast(from, dir, 30, true)
      expect(caster.cellCount).toBe(0)
      expect(caster.stats.built).toBe(0)
      expect(seen?.point.x).toBeCloseTo(6, 6)
      const plain = caster.cast(from, dir, 30)
      expect(caster.cellCount).toBeGreaterThan(0)
      expect(plain?.point.distanceTo(seen!.point)).toBeLessThan(1e-6)
      // Now through the listed (and maybe built) cubes: still the same hit, and still nothing listed.
      const cells = caster.cellCount
      expect(caster.cast(from, dir, 30, true)?.point.distanceTo(seen!.point)).toBeLessThan(1e-6)
      expect(caster.cellCount).toBe(cells)
    } finally {
      SurfaceCaster.sightLists = true
    }
  })

  it('a sight cast lists within its share of the budget, builds nothing on the main thread, and a quiet frame lists nothing', () => {
    const wall = floor(6, 1, 1, true)
    wall.rotation.z = Math.PI / 2
    wall.updateMatrixWorld(true)
    const from = new THREE.Vector3(-10, 1, 1)
    const dir = new THREE.Vector3(1, 0, 0)
    // No worker here (jsdom): the sight cast lists but never builds.
    SurfaceCaster.beginFrame()
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true), wall], 1e9)
    expect(caster.cast(from, dir, 30, true)?.point.x).toBeCloseTo(6, 6)
    expect(caster.cellCount).toBeGreaterThan(0)
    expect(caster.stats.sightListed).toBe(caster.cellCount)
    expect(caster.stats.built).toBe(0)
    SurfaceCaster.beginFrame(true)
    const quiet = new SurfaceCaster([floor(1, 0.5, 1, true), wall], 1e9)
    expect(quiet.cast(from, dir, 30, true)?.point.x).toBeCloseTo(6, 6)
    expect(quiet.cellCount).toBe(0)
    SurfaceCaster.beginFrame()
  })

  it('builds within a budget per frame, which starts over each frame', () => {
    const caster = new SurfaceCaster([floor(1, 0.5, 1, true), floor(3, 0.5, 1, true)], 0)
    caster.cast(new THREE.Vector3(1, 1, 1), down, 2)
    expect(caster.stats.built).toBe(0)
    SurfaceCaster.beginFrame()
    caster.cast(new THREE.Vector3(1, 1, 1), down, 2)
    expect(caster.stats.last.casts).toBe(1)
    expect(caster.stats.frame.casts).toBe(1)
    const budgeted = new SurfaceCaster([floor(1, 0.5, 1, true)], 50)
    budgeted.cast(new THREE.Vector3(1, 1, 1), down, 2)
    expect(budgeted.stats.built).toBe(1)
    expect(budgeted.stats.frame.built).toBe(1)
  })

  it('finds the same nearest hit and normal as a brute-force cast over every triangle, on many random rays', () => {
    const rand = mulberry32(0x5eed)
    const meshes: THREE.Mesh[] = []
    const add = (g: THREE.BufferGeometry, pos: [number, number, number], rot: [number, number, number], scale: [number, number, number], tree: boolean) => {
      if (tree) g.boundsTree = new MeshBVH(g)
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
      m.position.set(...pos)
      m.rotation.set(...rot)
      m.scale.set(...scale)
      m.updateMatrixWorld(true)
      meshes.push(m)
    }
    add(new THREE.BoxGeometry(3, 1, 2), [2, 0.5, 1], [0, 0.3, 0], [1, 1, 1], true)
    add(new THREE.BoxGeometry(1, 4, 1), [-3, 1, -2], [0.2, 0.4, 0.1], [1.5, 1, 0.7], false)
    add(new THREE.PlaneGeometry(20, 20, 4, 4).rotateX(-Math.PI / 2), [0, -1, 0], [0, 0, 0], [1, 1, 1], true)
    add(new THREE.SphereGeometry(1.2, 12, 8), [-1, 2.5, 3.5], [0, 0, 0], [1, 1.3, 1], true)
    // Dense enough that its cube splits (over the cap of one tree).
    add(new THREE.PlaneGeometry(1.8, 1.8, 100, 100).rotateX(-Math.PI / 2), [5, 2.5, -5], [0.1, 0, 0.05], [1, 1, 1], true)
    const triangles = worldTriangles(meshes)
    const targets = meshes.map((m) => new THREE.Box3().setFromObject(m))
    const fresh = new SurfaceCaster(meshes, 0) // never builds: the meshes' own trees
    const budget = new SurfaceCaster(meshes) // builds within its frame budget
    const warmed = new SurfaceCaster(meshes, 1e9) // builds every cube it reaches
    warmed.warm(new THREE.Vector3(5, 2.5, -5), 1.5, performance.now() + 1e6)
    expect(warmed.stats.split).toBeGreaterThan(0)
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let hits = 0
    for (let n = 0; n < 300; n++) {
      from.set(rand() * 16 - 8, rand() * 8 - 3, rand() * 16 - 8)
      if (n % 2 === 0) {
        const b = targets[n % targets.length]
        const to = new THREE.Vector3(b.min.x + rand() * (b.max.x - b.min.x), b.min.y + rand() * (b.max.y - b.min.y), b.min.z + rand() * (b.max.z - b.min.z))
        dir.subVectors(to, from).normalize()
      } else {
        dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      }
      const length = 0.5 + rand() * 25
      if (n % 10 === 0) SurfaceCaster.beginFrame()
      const want = bruteCast(triangles, from, dir, length)
      for (const [caster, sight] of [[fresh, false], [budget, false], [warmed, false], [fresh, true], [warmed, true]] as const) {
        const got = caster.cast(from, dir, length, sight)
        if (!want) { expect(got).toBeNull(); continue }
        expect(got).not.toBeNull()
        expect(got!.point.distanceTo(from)).toBeCloseTo(want.distance, 4)
        expect(got!.point.distanceTo(want.point)).toBeLessThan(1e-4)
        expect(got!.normal.dot(want.normal)).toBeGreaterThan(1 - 1e-4)
      }
      if (want) hits++
    }
    expect(hits).toBeGreaterThan(100)
  })

  it('blocked answers exactly cast(..., true) !== null, and the far bound changes no hit, for fewer tree casts', () => {
    const rand = mulberry32(0xb10c)
    const meshes: THREE.Mesh[] = []
    // Long merged slabs whose boxes span the scene (as a map's batches do), rotated and scaled.
    for (let n = 0; n < 12; n++) {
      const g = new THREE.PlaneGeometry(14, 14, 6, 6).rotateX(-Math.PI / 2)
      if (n % 2 === 0) g.boundsTree = new MeshBVH(g)
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
      m.position.set(rand() * 6 - 3, rand() * 10 - 5, rand() * 6 - 3)
      m.rotation.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1)
      m.scale.set(0.6 + rand(), 1, 0.6 + rand())
      m.updateMatrixWorld(true)
      meshes.push(m)
    }
    const fresh = new SurfaceCaster(meshes, 0) // sight casts through unlisted cubes: the meshes' own trees
    const warmed = new SurfaceCaster(meshes, 1e9)
    warmed.warm(new THREE.Vector3(), 4, performance.now() + 1e6)
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let blockedRays = 0
    const meshCasts = { cast: 0, blocked: 0 }
    try {
      for (let n = 0; n < 400; n++) {
        from.set(rand() * 16 - 8, rand() * 16 - 8, rand() * 16 - 8)
        dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
        const length = 0.5 + rand() * 30
        for (const caster of [fresh, warmed]) {
          // The far bound off (every tree cast to the segment's end, as before) and on: the same hit, bit for bit.
          SurfaceCaster.boundFar = false
          const before = caster.stats.meshCasts
          const unbounded = caster.cast(from, dir, length, true)
          const unboundedMeshCasts = caster.stats.meshCasts - before
          SurfaceCaster.boundFar = true
          const bounded = caster.cast(from, dir, length, true)
          expect(bounded === null).toBe(unbounded === null)
          if (bounded && unbounded) {
            expect(bounded.point.toArray()).toEqual(unbounded.point.toArray())
            expect(bounded.normal.toArray()).toEqual(unbounded.normal.toArray())
          }
          const mid = caster.stats.meshCasts
          expect(caster.blocked(from, dir, length)).toBe(unbounded !== null)
          if (caster === fresh) {
            meshCasts.cast += unboundedMeshCasts
            meshCasts.blocked += caster.stats.meshCasts - mid
          }
        }
        if (fresh.cast(from, dir, length, true)) blockedRays++
      }
    } finally {
      SurfaceCaster.boundFar = true
    }
    expect(blockedRays).toBeGreaterThan(100)
    expect(blockedRays).toBeLessThan(380)
    expect(meshCasts.blocked).toBeLessThan(meshCasts.cast)
    // This scene set's counts: a mesh tree cast for every mesh the ray's box test admits before,
    // about half of them once `blocked` stops at its first hit.
    expect({ blockedRays, ...meshCasts }).toEqual({ blockedRays: 292, cast: 2827, blocked: 1403 })
  })

  it('reports the hit triangle in world space when asked, through a mesh tree or a cube tree, and leaves it on a miss', () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1.5), new THREE.MeshBasicMaterial())
    box.geometry.boundsTree = new MeshBVH(box.geometry)
    box.position.set(1.3, 0.4, 0.8)
    box.rotation.set(0.2, 0.5, 0.1)
    box.scale.set(1.2, 0.9, 1)
    box.updateMatrixWorld(true)
    const fresh = new SurfaceCaster([box], 0) // never builds: the mesh's own tree, in its space
    const warmed = new SurfaceCaster([box], 1e9)
    warmed.warm(new THREE.Vector3(1.3, 0.4, 0.8), 2, performance.now() + 1e6)
    expect(warmed.stats.built).toBeGreaterThan(0)
    const from = new THREE.Vector3(-6, 3, -5)
    const to = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const tri = new THREE.Triangle()
    const ray = new THREE.Ray()
    const on = new THREE.Vector3()
    const rand = mulberry32(7)
    for (const caster of [fresh, warmed]) {
      for (const sight of [true, false]) {
        for (let n = 0; n < 20; n++) {
          to.set(1.3 + (rand() - 0.5), 0.4 + (rand() - 0.5) * 0.6, 0.8 + (rand() - 0.5))
          dir.subVectors(to, from).normalize()
          const plain = caster.cast(from, dir, 30, sight)
          const hit = caster.cast(from, dir, 30, sight, tri)
          expect(hit).not.toBeNull()
          expect(hit!.point.distanceTo(plain!.point)).toBeLessThan(1e-9) // asking for the triangle changes nothing else
          // The hit point lies on the reported triangle, and the ray meets it there.
          expect(tri.closestPointToPoint(hit!.point, on).distanceTo(hit!.point)).toBeLessThan(1e-4)
          ray.set(from, dir)
          expect(ray.intersectTriangle(tri.a, tri.b, tri.c, false, on)?.distanceTo(hit!.point) ?? Infinity).toBeLessThan(1e-4)
        }
      }
    }
    const before = tri.a.clone()
    expect(fresh.cast(new THREE.Vector3(20, 20, 20), new THREE.Vector3(1, 0, 0), 5, true, tri)).toBeNull()
    expect(tri.a.equals(before)).toBe(true)
  })

  it('answers bit for bit as the string-keyed caster did (hits, normals, triangles, cubes walked), splits and far cubes included', () => {
    // A fingerprint of every answer over a fixed scene and fixed rays, recorded on the caster before
    // its cubes got numeric keys and per-level half scratch (perf/exact2): any change of a hit, a
    // normal, a triangle, the cubes listed or the cubes walked changes it. Sight casts on the old path
    // (sightLists off: they list nothing, as when this was recorded); the listing path's answers are
    // held to the old path's by 'sight casts answer the same with listing on and off'.
    SurfaceCaster.sightLists = false
    onTestFinished(() => { SurfaceCaster.sightLists = true })
    const rand = mulberry32(0xe4ac7)
    const meshes: THREE.Mesh[] = []
    const add = (g: THREE.BufferGeometry, pos: [number, number, number], rot: [number, number, number]) => {
      g.boundsTree = new MeshBVH(g)
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
      m.position.set(...pos)
      m.rotation.set(...rot)
      m.updateMatrixWorld(true)
      meshes.push(m)
    }
    // Dense enough to split twice (level 2 halves), on both sides of the origin.
    add(new THREE.PlaneGeometry(1.8, 1.8, 200, 200).rotateX(-Math.PI / 2), [1, 0.7, 1], [0.05, 0, 0.1])
    add(new THREE.PlaneGeometry(1.8, 1.8, 110, 110).rotateX(-Math.PI / 2), [-3, -1.3, -3], [0, 0, 0])
    add(new THREE.BoxGeometry(3, 1, 2), [2, 0.5, -2], [0, 0.3, 0])
    add(new THREE.SphereGeometry(1.2, 12, 8), [-1, 2.5, 3.5], [0, 0, 0])
    add(new THREE.PlaneGeometry(30, 30, 6, 6).rotateX(-Math.PI / 2), [0, -2.2, 0], [0, 0.2, 0])
    // Far from the origin: cube indices beyond the numeric key's range (they keep string keys).
    add(new THREE.BoxGeometry(2, 2, 2), [300001, 1, 1], [0.1, 0.2, 0])
    add(new THREE.BoxGeometry(2, 2, 2), [-140001, 1, 1], [0.1, 0.2, 0])
    const casters = [new SurfaceCaster(meshes, 0), new SurfaceCaster(meshes, 1e9), new SurfaceCaster(meshes, 1e9)]
    casters[2].warm(new THREE.Vector3(1, 0.7, 1), 1.2, performance.now() + 1e6)
    casters[2].warm(new THREE.Vector3(-3, -1.3, -3), 1.2, performance.now() + 1e6)
    expect(casters[1].stats.split + casters[2].stats.split).toBeGreaterThan(0)
    const out: number[] = []
    const tri = new THREE.Triangle()
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const centers: [number, number, number][] = [[1, 0.7, 1], [-3, -1.3, -3], [2, 0.5, -2], [-1, 2.5, 3.5], [300001, 1, 1], [-140001, 1, 1]]
    for (let n = 0; n < 600; n++) {
      const c = centers[n % centers.length]
      from.set(c[0] + rand() * 8 - 4, c[1] + rand() * 6 - 2, c[2] + rand() * 8 - 4)
      if (n % 3 === 0) dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      else dir.set(c[0] + rand() - 0.5 - from.x, c[1] + rand() - 0.5 - from.y, c[2] + rand() - 0.5 - from.z).normalize()
      const length = 0.3 + rand() * 12
      for (const caster of casters) {
        for (const sight of [false, true]) {
          tri.a.set(0, 0, 0); tri.b.set(0, 0, 0); tri.c.set(0, 0, 0)
          const hit = caster.cast(from, dir, length, sight, tri)
          if (!hit) out.push(-1)
          else out.push(hit.point.x, hit.point.y, hit.point.z, hit.normal.x, hit.normal.y, hit.normal.z,
            tri.a.x, tri.a.y, tri.a.z, tri.b.x, tri.b.y, tri.b.z, tri.c.x, tri.c.y, tri.c.z)
        }
        out.push(caster.blocked(from, dir, length) ? 1 : 0)
      }
    }
    for (const caster of casters) out.push(caster.cellCount, caster.stats.cubesVisited, caster.stats.meshCasts, caster.stats.built, caster.stats.split)
    // FNV-1a over the answers' float64 bits.
    const bytes = new Uint8Array(new Float64Array(out).buffer)
    let h = 0x811c9dc5
    for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0
    expect({ count: out.length, digest: h.toString(16) }).toEqual({ count: 35235, digest: '517c1318' })
  })

  it('turns the normal with the mesh', () => {
    const wall = floor(1, 1, 1)
    wall.rotation.z = Math.PI / 2
    wall.updateMatrixWorld(true)
    const hit = new SurfaceCaster([wall]).cast(new THREE.Vector3(0.5, 1, 1), new THREE.Vector3(1, 0, 0), 1)
    expect(Math.abs(hit?.normal.x ?? 0)).toBeCloseTo(1, 6)
  })
})

/** The caster's private state the sight-listing tests reach: its cubes and its worker. */
type SightInternals = {
  cubes: Map<number, { tree: unknown; pending: boolean; split: boolean }>
  workerGone: boolean
  workerFor(): Worker | null
  onWorkerBuild(a: unknown): void
}
function internals(caster: SurfaceCaster): SightInternals {
  return caster as unknown as SightInternals
}

/** A fake worker that answers each build at once (the worker module's own build), or holds the requests. */
function fakeWorker(hold: BuildRequest[] | null): Worker {
  let onmessage: ((e: MessageEvent) => void) | null = null
  return {
    postMessage(req: BuildRequest) {
      if (hold) { hold.push(req); return }
      onCasterBuildMessage({ data: req } as MessageEvent<BuildRequest>, (a) => { onmessage?.({ data: a } as MessageEvent) })
    },
    set onmessage(f: ((e: MessageEvent) => void) | null) { onmessage = f },
    get onmessage() { return onmessage },
    onerror: null,
    terminate(): void {},
  } as unknown as Worker
}

/** Gives `caster` the worker `w` (jsdom has no `Worker`: a stub stands in while it is made). */
function withWorker(caster: SurfaceCaster, w: Worker): SurfaceCaster {
  const real = (globalThis as Record<string, unknown>)['Worker']
  ;(globalThis as Record<string, unknown>)['Worker'] = class Worker {}
  window.__it3dCasterWorkerFactory = () => w
  try {
    internals(caster).workerFor()
  } finally {
    delete window.__it3dCasterWorkerFactory
    ;(globalThis as Record<string, unknown>)['Worker'] = real
  }
  return caster
}

/** A map-like scene: long merged slabs whose boxes span it, a box, and a floor dense enough to split. */
function sightScene(seed: number): THREE.Mesh[] {
  const rand = mulberry32(seed)
  const meshes: THREE.Mesh[] = []
  for (let n = 0; n < 10; n++) {
    const g = new THREE.PlaneGeometry(14, 14, 6, 6).rotateX(-Math.PI / 2)
    if (n % 2 === 0) g.boundsTree = new MeshBVH(g)
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial())
    m.position.set(rand() * 6 - 3, rand() * 10 - 5, rand() * 6 - 3)
    m.rotation.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1)
    m.scale.set(0.6 + rand(), 1, 0.6 + rand())
    m.updateMatrixWorld(true)
    meshes.push(m)
  }
  const box = new THREE.Mesh(new THREE.BoxGeometry(3, 1, 2), new THREE.MeshBasicMaterial())
  box.position.set(2, 0.5, 1)
  box.updateMatrixWorld(true)
  meshes.push(box)
  const dense = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8, 100, 100).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial())
  dense.geometry.boundsTree = new MeshBVH(dense.geometry)
  dense.position.set(5, 2.5, -5)
  dense.updateMatrixWorld(true)
  meshes.push(dense)
  return meshes
}

describe('SurfaceCaster sight listing', () => {
  afterEach(() => {
    SurfaceCaster.sightLists = true
    vi.restoreAllMocks()
    delete window.__it3dPerfToggles
    delete window.__it3dCasterVerify
    SurfaceCaster.beginFrame()
  })

  it('sight casts answer the same with listing on and off, across cube states (unlisted, listed-unbuilt, pending, built, split)', () => {
    const meshes = sightScene(0x51647)
    const rand = mulberry32(0x5167)
    // The reference: a caster no cast ever lists through (the old path, every cube unlisted).
    const pristine = new SurfaceCaster(meshes, 0)
    const listedUnbuilt = new SurfaceCaster(meshes, 1e9)
    internals(listedUnbuilt).workerGone = true // no worker: sight casts list, never build
    const held: BuildRequest[] = []
    const pending = withWorker(new SurfaceCaster(meshes, 1e9), fakeWorker(held))
    const built = withWorker(new SurfaceCaster(meshes, 1e9), fakeWorker(null))
    const split = withWorker(new SurfaceCaster(meshes, 1e9), fakeWorker(null))
    split.warm(new THREE.Vector3(5, 2.5, -5), 1.5, performance.now() + 1e6)
    expect(split.stats.split).toBeGreaterThan(0)
    const casters = [listedUnbuilt, pending, built, split]
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let hits = 0
    for (let n = 0; n < 300; n++) {
      if (n % 25 === 0) SurfaceCaster.beginFrame()
      from.set(rand() * 16 - 8, rand() * 12 - 6, rand() * 16 - 8)
      if (n % 3 === 0) dir.set(5 - from.x, 2.5 - from.y, -5 - from.z).normalize()
      else dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      const length = 0.5 + rand() * 30
      SurfaceCaster.sightLists = false
      const want = pristine.cast(from, dir, length, true)
      const wantBlocked = pristine.blocked(from, dir, length)
      expect(wantBlocked).toBe(want !== null)
      for (const caster of casters) {
        for (const lists of [false, true, false]) {
          SurfaceCaster.sightLists = lists
          const got = caster.cast(from, dir, length, true)
          expect(got === null).toBe(want === null)
          if (got && want) {
            expect(got.point.distanceTo(want.point)).toBeLessThan(1e-4)
            expect(Math.abs(got.normal.dot(want.normal))).toBeGreaterThan(1 - 1e-4)
          }
          expect(caster.blocked(from, dir, length)).toBe(wantBlocked)
        }
      }
      if (want) hits++
    }
    expect(hits).toBeGreaterThan(80)
    expect(pristine.cellCount).toBe(0)
    // Each caster reached the state it stands for.
    expect(listedUnbuilt.stats.sightListed).toBeGreaterThan(0)
    expect(listedUnbuilt.stats.built).toBe(0)
    expect(held.length).toBeGreaterThan(0)
    expect([...internals(pending).cubes.values()].some((c) => c.pending)).toBe(true)
    expect(built.stats.workerBuilds).toBeGreaterThan(0)
    expect(built.stats.sightListed).toBeGreaterThan(0)
  })

  it('sight casts spend at most SIGHT_SHARE of the frame budget, and plain casts still get the rest', () => {
    // A clock that moves 0.05 ms at each read: every listing costs about that.
    let t = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => (t += 0.05))
    const meshes = sightScene(0xca9)
    const caster = new SurfaceCaster(meshes)
    internals(caster).workerGone = true
    SurfaceCaster.beginFrame()
    const rand = mulberry32(0xca91)
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    for (let n = 0; n < 200; n++) {
      from.set(rand() * 16 - 8, rand() * 12 - 6, rand() * 16 - 8)
      dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      caster.cast(from, dir, 30, true)
    }
    const f = caster.stats.frame
    expect(f.sightListed).toBeGreaterThan(0)
    expect(f.spentMs).toBeGreaterThanOrEqual(BUILD_MS * SIGHT_SHARE)
    // One listing may finish past the share (a listing started is finished): never more.
    expect(f.spentMs).toBeLessThan(BUILD_MS * SIGHT_SHARE + 0.2)
    const sightSpent = f.spentMs
    for (let n = 0; n < 200 && caster.stats.frame.spentMs < BUILD_MS; n++) {
      from.set(rand() * 16 - 8, rand() * 12 - 6, rand() * 16 - 8)
      dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      caster.cast(from, dir, 3)
    }
    expect(caster.stats.frame.spentMs).toBeGreaterThan(sightSpent)
    expect(caster.stats.frame.spentMs).toBeGreaterThanOrEqual(BUILD_MS)
  })

  it('casterVerify returns the old answer, records no mismatch on agreeing casts, and the old path lists nothing', () => {
    const meshes = sightScene(0x7e51)
    const rand = mulberry32(0x7e52)
    window.__it3dPerfToggles = { casterVerify: true }
    const caster = withWorker(new SurfaceCaster(meshes, 1e9), fakeWorker(null))
    const from = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let n = 0
    for (; n < 100; n++) {
      from.set(rand() * 16 - 8, rand() * 12 - 6, rand() * 16 - 8)
      dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      caster.cast(from, dir, 25, true)
      caster.blocked(from, dir, 25)
    }
    const v = window.__it3dCasterVerify!
    expect(v.casts).toBe(2 * n)
    expect(v.mismatches).toBe(0)
    expect(v.samples).toEqual([])
    expect(caster.cellCount).toBeGreaterThan(0)
    // With listing off, both runs are the old path: nothing listed, nothing built.
    SurfaceCaster.sightLists = false
    const old = new SurfaceCaster(meshes, 1e9)
    for (let m = 0; m < 50; m++) {
      from.set(rand() * 16 - 8, rand() * 12 - 6, rand() * 16 - 8)
      dir.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize()
      old.cast(from, dir, 25, true)
    }
    expect(old.cellCount).toBe(0)
    expect(old.stats.built).toBe(0)
  })
})

describe('SurfaceCaster warm before a blast', () => {
  it('pre-lists every cube the sparks around the blast list on the fly: none is listed or gathered in their frames, and the hits are the same', () => {
    const meshes = sightScene(0x5a4c)
    const rand = mulberry32(0x5a4d)
    // Around the dense floor, so a cube splits and its halves are pre-listed too.
    const center = new THREE.Vector3(5, 2.5, -5)
    const radius = 2
    const onTheFly = new SurfaceCaster(meshes, 1e9)
    const warmed = new SurfaceCaster(meshes, 1e9)
    warmed.warm(center, radius, performance.now() + 1e6)
    expect(warmed.stats.split).toBeGreaterThan(0)
    const listed = warmed.cellCount
    const gathered = warmed.stats.built
    const from = new THREE.Vector3()
    const to = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const inRange = (out: THREE.Vector3) => out.set(
      center.x + (rand() * 2 - 1) * radius, center.y + (rand() * 2 - 1) * radius, center.z + (rand() * 2 - 1) * radius)
    let hits = 0
    for (let n = 0; n < 400; n++) {
      if (n % 20 === 0) SurfaceCaster.beginFrame()
      // A spark's step: both ends within the warmed range (a segment stays in the range's box).
      inRange(from)
      inRange(to)
      const length = to.distanceTo(from)
      if (!(length > 0)) continue
      dir.subVectors(to, from).divideScalar(length)
      const want = onTheFly.cast(from, dir, length)
      const got = warmed.cast(from, dir, length)
      expect(got === null).toBe(want === null)
      if (got && want) {
        hits++
        expect(got.point.distanceTo(want.point)).toBeLessThan(1e-9)
        expect(got.normal.dot(want.normal)).toBeGreaterThan(1 - 1e-9)
      }
    }
    expect(hits).toBeGreaterThan(20)
    // Nothing listed or gathered inside the sparks' casts.
    expect(warmed.cellCount).toBe(listed)
    expect(warmed.stats.built).toBe(gathered)
    // Every cube the sparks listed on the fly is one warm listed beforehand.
    const pre = internals(warmed).cubes
    expect(onTheFly.cellCount).toBeGreaterThan(0)
    for (const key of internals(onTheFly).cubes.keys()) expect(pre.has(key)).toBe(true)
  })
})
