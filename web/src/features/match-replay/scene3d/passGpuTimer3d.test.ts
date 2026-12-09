// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import type * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { PASS_GPU_FRAMES, PASS_GPU_SMOOTHING, PassCpuBook, PassGpuTimer, PassTimeBook, type QueryOps } from './passGpuTimer3d'

describe('PassCpuBook', () => {
  it('charges each pass its own time, a nested pass excluded, and smooths across frames', () => {
    const book = new PassCpuBook(3)
    // frame 1: scene 0-10 with shadow nested 2-5 inside it; bloom 12-14; the gap 10-12 belongs to no pass
    book.beginFrame(true, 0)
    book.enter(0, 0)
    book.enter(1, 2)
    book.leave(1, 5)
    book.leave(0, 10)
    book.enter(2, 12)
    book.leave(2, 14)
    book.endFrame(15)
    expect(book.ms(0)).toBeCloseTo(7)
    expect(book.ms(1)).toBeCloseTo(3)
    expect(book.ms(2)).toBeCloseTo(2)
    // frame 2: only scene, 10 ms; bloom absent decays toward 0
    book.beginFrame(true, 100)
    book.enter(0, 100)
    book.leave(0, 110)
    book.endFrame(110)
    expect(book.ms(0)).toBeCloseTo(7 + (10 - 7) * PASS_GPU_SMOOTHING)
    expect(book.ms(2)).toBeCloseTo(2 - 2 * PASS_GPU_SMOOTHING)
  })

  it('times nothing on a frame begun off', () => {
    const book = new PassCpuBook(1)
    book.beginFrame(false, 0)
    book.enter(0, 0)
    book.leave(0, 5)
    book.endFrame(5)
    expect(book.ms(0)).toBeUndefined()
  })
})

interface FakeQuery { id: number; ns: number; ready: boolean }

/**
 * A stand-in GPU: one active query at most (beginning a second throws, as WebGL2 errors), a clock
 * advanced by `spend`, every query's result held until `finish` makes it available.
 */
function fakeGpu() {
  let active: FakeQuery | null = null
  let started = 0
  let clock = 0
  let disjoint = false
  let made = 0
  const removed: FakeQuery[] = []
  const all: FakeQuery[] = []
  const ops: QueryOps<FakeQuery> = {
    create: () => { const q = { id: made++, ns: 0, ready: false }; all.push(q); return q },
    begin: (q) => {
      if (active) throw new Error('a query is already active')
      active = q
      started = clock
      q.ready = false
    },
    end: () => {
      if (!active) throw new Error('no active query')
      active.ns = clock - started
      active = null
    },
    available: (q) => q.ready,
    result: (q) => { if (!q.ready) throw new Error('read before available'); return q.ns },
    disjoint: () => { const d = disjoint; disjoint = false; return d },
    remove: (q) => { removed.push(q) },
  }
  return {
    ops,
    spend: (ms: number) => { clock += ms * 1e6 },
    finish: () => { for (const q of all) if (active !== q) q.ready = true },
    goDisjoint: () => { disjoint = true },
    get made() { return made },
    get active() { return active },
    removed,
  }
}

const SCENE = 0
const SHADOW = 1
const BLOOM = 2

/** One frame: the scene pass with a shadow update nested inside it, then the bloom. */
function frame(book: PassTimeBook<FakeQuery>, gpu: ReturnType<typeof fakeGpu>, on = true) {
  book.beginFrame(on)
  book.enter(SCENE)
  gpu.spend(1)
  book.enter(SHADOW)
  gpu.spend(3)
  book.leave(SHADOW)
  gpu.spend(5)
  book.leave(SCENE)
  gpu.spend(100) // between passes: timed by none
  book.enter(BLOOM)
  gpu.spend(2)
  book.leave(BLOOM)
  book.endFrame()
}

describe('PassTimeBook', () => {
  it('times nested passes as sequential segments, the child out of the parent', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    frame(book, gpu)
    expect(book.ms(SCENE)).toBeUndefined() // nothing read yet: never waits on the GPU
    gpu.finish()
    book.beginFrame(false)
    expect(book.ms(SCENE)).toBeCloseTo(6)
    expect(book.ms(SHADOW)).toBeCloseTo(3)
    expect(book.ms(BLOOM)).toBeCloseTo(2)
  })

  it('reads results only once available, frames later, and smooths each pass per measured frame', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    frame(book, gpu)
    frame(book, gpu) // the first frame is not ready: nothing is read
    expect(book.ms(SCENE)).toBeUndefined()
    gpu.finish()
    book.beginFrame(true)
    book.enter(BLOOM)
    gpu.spend(12)
    book.leave(BLOOM)
    book.endFrame()
    expect(book.ms(BLOOM)).toBeCloseTo(2)
    gpu.finish()
    book.beginFrame(false)
    // The third frame drew no scene: it counts 0 for the scene and the shadow.
    expect(book.ms(BLOOM)).toBeCloseTo(2 + (12 - 2) * PASS_GPU_SMOOTHING)
    expect(book.ms(SCENE)).toBeCloseTo(6 * (1 - PASS_GPU_SMOOTHING))
    expect(book.ms(SHADOW)).toBeCloseTo(3 * (1 - PASS_GPU_SMOOTHING))
  })

  it('drops the frames read when the GPU went disjoint', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    frame(book, gpu)
    gpu.finish()
    gpu.goDisjoint()
    book.beginFrame(false)
    expect(book.ms(SCENE)).toBeUndefined()
    frame(book, gpu)
    gpu.finish()
    book.beginFrame(false)
    expect(book.ms(SCENE)).toBeCloseTo(6)
  })

  it('reuses its pooled queries and makes none on frames not timed', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    frame(book, gpu)
    const made = gpu.made
    expect(made).toBe(4) // scene, shadow, the scene's tail, bloom
    for (let i = 0; i < 20; i++) {
      gpu.finish()
      frame(book, gpu)
      frame(book, gpu, false)
    }
    expect(gpu.made).toBe(made)
    book.dispose()
    expect(gpu.removed.length).toBe(made)
    expect(gpu.active).toBeNull()
  })

  it('stops timing new frames while too many are in flight, and resumes once they are read', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    for (let i = 0; i < PASS_GPU_FRAMES + 3; i++) frame(book, gpu)
    expect(gpu.made).toBe(4 * PASS_GPU_FRAMES)
    gpu.finish()
    frame(book, gpu)
    gpu.finish()
    book.beginFrame(false)
    expect(book.ms(SCENE)).toBeCloseTo(6)
  })

  it('drops a frame whose passes were left unbalanced, and closes its query', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    book.beginFrame(true)
    book.enter(SCENE)
    gpu.spend(4)
    book.endFrame() // the scene never left
    expect(gpu.active).toBeNull()
    gpu.finish()
    book.beginFrame(false)
    expect(book.ms(SCENE)).toBeUndefined()
  })

  it('forgets a pass that left the chain', () => {
    const gpu = fakeGpu()
    const book = new PassTimeBook(gpu.ops, 3)
    frame(book, gpu)
    gpu.finish()
    book.beginFrame(false)
    expect(book.ms(BLOOM)).toBeCloseTo(2)
    book.forget(BLOOM)
    expect(book.ms(BLOOM)).toBeUndefined()
  })
})

describe('PassGpuTimer', () => {
  it('is inert without the timer extension: every value undefined, nothing written', () => {
    const timer = new PassGpuTimer({} as THREE.WebGLRenderer)
    timer.beginFrame(true)
    timer.enter('scene')
    timer.leave('scene')
    timer.endFrame()
    expect(timer.ms('scene')).toBeUndefined()
    const passes = { scene: { calls: 1, triangles: 1 } } as unknown as Parameters<PassGpuTimer['fill']>[0]
    timer.fill(passes)
    expect('gpuMs' in passes.scene).toBe(false)
    timer.dispose()
  })
})
