// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { spartanSkeleton } from '../test/spartanSkeleton'
import { RagdollJob, seedOf, type RagdollBake } from './ragdollBake3d'
import { bonesOf, packDeathFrame, readDeathFrame, unpackDeathFrame, type PackedDeathFrame, type DeathFrame } from './ragdollBones3d'
import type { KickInput, KickKind } from './ragdollKick3d'
import type { TriangleSource } from './ragdollPatch3d'
import { WorkerBaker, type WorkerOutMessage } from './ragdollWorkerBaker3d'

/** A flat floor at height `y` (two large triangles), and a step `step` tall at x > 0.3. */
function floor(y = 0, step = 0): TriangleSource {
  const quad = (x0: number, x1: number, h: number) => [x0, h, -20, x1, h, 20, x1, h, -20, x0, h, -20, x0, h, 20, x1, h, 20]
  const riser = (x: number, h0: number, h1: number) => [x, h0, -20, x, h1, 20, x, h1, -20, x, h0, -20, x, h0, 20, x, h1, 20]
  const tris = step === 0 ? quad(-20, 20, y) : [...quad(-20, 0.3, y), ...riser(0.3, y, y + step), ...quad(0.3, 20, y + step)]
  return { trianglesIn: () => Float32Array.from(tris) }
}

const NONE: Omit<KickInput, 'kind'> = { velocity: [0, 0, 0], from: null, dir: [1, 0, 0], blast: null, vehicle: null, seed: 7 }

/** The test skeleton standing at feet `feet`, facing +X. */
function standing(feet = new THREE.Vector3()): { root: THREE.Group; bones: THREE.Bone[]; names: string[] } {
  const root = spartanSkeleton()
  root.position.copy(feet)
  root.updateMatrixWorld(true)
  const bones = bonesOf(root)
  return { root, bones, names: bones.map((b) => b.name) }
}

/** The same death as `RagdollJob.start`'s input, built from the posed skeleton. */
function start(kind: KickKind, world: TriangleSource) {
  const s = standing()
  return { bones: s.bones, names: s.names, feet: new THREE.Vector3(), yaw: 0, kick: { ...NONE, kind }, world }
}

/** The box a patch message names (min x y z, max x y z). */
function boxOf(b: readonly number[]): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]))
}

describe('packed death frame', () => {
  it('pack/unpack round trip: the same arrays, quaternions and matrix to the bit', () => {
    const s = standing()
    const f = readDeathFrame(s.bones, s.names)
    if (!f) throw new Error('no death frame')
    const p = packDeathFrame(f)
    const g = unpackDeathFrame(p)
    expect(g.names).toEqual(f.names)
    expect(Array.from(g.base)).toEqual(Array.from(f.base))
    expect(Array.from(g.index)).toEqual(Array.from(f.index))
    expect(Array.from(g.anchor)).toEqual(Array.from(f.anchor))
    f.world0.forEach((q, i) => expect(Array.from(g.world0[i].toArray())).toEqual(Array.from(q.toArray())))
    f.chain.forEach((q, i) => expect(Array.from(g.chain[i].toArray())).toEqual(Array.from(q.toArray())))
    expect(Array.from(g.pelvisParentInv.elements)).toEqual(Array.from(f.pelvisParentInv.elements))
    // The packed form is the message shape (typed arrays, no THREE objects): the fields it carries.
    const packed: PackedDeathFrame = p
    expect(packed.world0).toBeInstanceOf(Float64Array)
    expect(packed.chain).toBeInstanceOf(Float64Array)
    expect(packed.pelvisParentInv).toBeInstanceOf(Float64Array)
    const unpacked: DeathFrame = g
    expect(unpacked.world0).toHaveLength(f.world0.length)
    expect(unpacked.chain).toHaveLength(f.chain.length)
  })
})

describe('worker bake', () => {
  it('the same death, worker and main thread: the track to the bit', () => {
    for (const kind of ['shot', 'blast'] as const) {
      const world = floor()
      const seed = seedOf(start(kind, world))
      if (!seed) throw new Error('no seed')

      const main = RagdollJob.fromSeed(seed, world).advance(Infinity)
      if (!main) throw new Error('main bake failed')

      const out: WorkerOutMessage[] = []
      const baker = new WorkerBaker((msg, transfer) => {
        if (msg.type === 'done') expect(transfer).toEqual([msg.bake.rot.buffer, msg.bake.pelvis.buffer])
        else expect(transfer).toBeTypeOf('undefined')
        out.push(msg)
      })
      baker.onMessage({ type: 'bake', id: 0, seed })

      // The worker asks for the map chunk it needs ('patch'); answer it with the map read of the
      // box it named, and let it ask again until it is done (the body falls past the chunk's edge).
      let done: RagdollBake | null = null
      for (;;) {
        const patch = out.find((m) => m.type === 'patch')
        if (patch && patch.type === 'patch') {
          out.splice(out.indexOf(patch), 1)
          baker.onMessage({ type: 'tris', id: 0, tris: world.trianglesIn(boxOf(patch.box)) })
          continue
        }
        const next = out.shift()
        if (!next) throw new Error('stalled')
        if (next.type === 'failed') throw new Error('worker bake failed')
        if (next.type !== 'done') continue
        done = next.bake
        break
      }
      expect(done).not.toBeNull()
      expect(done!.count).toBe(main.count)
      expect(Array.from(done!.rot)).toEqual(Array.from(main.rot))
      expect(Array.from(done!.pelvis)).toEqual(Array.from(main.pelvis))
      expect(done!.seconds).toBe(main.seconds)
      expect(done!.rested).toBe(main.rested)
      expect(done!.names).toEqual(main.names)
      expect(done!.feet.distanceTo(main.feet)).toBe(0)
      expect(done!.yaw).toBe(main.yaw)
    }
  })

  it('a job with no world reports its pending patch on the first advance', () => {
    const world = floor()
    const seed = seedOf(start('melee', world))
    if (!seed) throw new Error('no seed')
    const job = RagdollJob.fromSeed(seed, null)
    const bake = job.advance(Infinity)
    expect(bake).toBeNull()
    expect(job.pendingPatch).not.toBeNull()
    const box = job.pendingPatch as THREE.Box3
    job.supplyPatch(world.trianglesIn(box))
    expect(job.pendingPatch).toBeNull()
    // The body keeps falling past the first chunk's edge; the job asks for the next one the same way.
    let done = job.advance(Infinity)
    let feeds = 1
    while (!done && feeds < 12) {
      const b = job.pendingPatch as THREE.Box3
      job.supplyPatch(world.trianglesIn(b))
      expect(job.pendingPatch).toBeNull()
      feeds++
      done = job.advance(Infinity)
    }
    expect(done).not.toBeNull()
    expect(job.pendingPatch).toBeNull()
  })

  it('a second bake while the first waits for its tris replaces it: the answers carry the new id', () => {
    const world = floor()
    const seedA = seedOf(start('shot', world))
    const seedB = seedOf(start('blast', world))
    if (!seedA || !seedB) throw new Error('no seed')

    const out: WorkerOutMessage[] = []
    const baker = new WorkerBaker((msg) => { out.push(msg) })

    // Job A starts and asks for its map chunk.
    baker.onMessage({ type: 'bake', id: 1, seed: seedA })
    const first = out[0]
    if (!first || first.type !== 'patch' || first.id !== 1) throw new Error('A did not ask for its patch')

    // Job B replaces A while A still waits for its 'tris'.
    out.length = 0
    baker.onMessage({ type: 'bake', id: 2, seed: seedB })

    // The stale 'tris' for the superseded job A is dropped (the current job is B, id 2)...
    baker.onMessage({ type: 'tris', id: 1, tris: world.trianglesIn(boxOf(first.box)) })
    const beforeB = out.filter((m) => m.type === 'done' && m.id === 1)
    expect(beforeB).toHaveLength(0)

    // ...and B's answers carry the new id, with B's own bake.
    let done: WorkerOutMessage | null = null
    for (;;) {
      const patch = out.find((m) => m.type === 'patch')
      if (patch && patch.type === 'patch') {
        out.splice(out.indexOf(patch), 1)
        baker.onMessage({ type: 'tris', id: patch.id, tris: world.trianglesIn(boxOf(patch.box)) })
        continue
      }
      done = out.shift() ?? null
      if (!done) throw new Error('stalled')
      if (done.type === 'patch') continue
      break
    }
    if (!done || done.type !== 'done') throw new Error('no done')
    expect(done.id).toBe(2)
    const mainB = RagdollJob.fromSeed(seedB, world).advance(Infinity)
    if (!mainB) throw new Error('main bake failed')
    expect(Array.from(done.bake.rot)).toEqual(Array.from(mainB.rot))
    expect(Array.from(done.bake.pelvis)).toEqual(Array.from(mainB.pelvis))
  })
})
