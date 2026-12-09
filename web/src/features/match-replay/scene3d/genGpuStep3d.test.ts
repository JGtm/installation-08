// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { GeneratorEntry, GeneratorParticles } from './particleGenerators3d'
import { packGenerator } from './particleGpuUpdate3d'
import * as THREE from 'three'
import { birthDispatch, genGpuLoopReasons, occupantAt } from './genGpuStep3d'
import { capBinds, emissionOf, emissionTable, emittedBy, freshPlan, genGpuReasons, playEnd, seekSteps, genStepFragment, splitTime, GenGpuSchedule, cpuRowReference, genGpuCap, genGpuCpuCap, genGpuStats, gpuRowTwin, newRowState, type PlayRow } from './genGpuStep3d'
import { GEN_DRAW_GLSL, genDraw } from './particleRandom3d'
import { GEN_GPU_VERTEX } from './genGpuPool3d'

function gen(over: Partial<GeneratorParticles> = {}, maxCount = 64): GeneratorEntry {
  const particles: GeneratorParticles = {
    ints: { max_count: maxCount, initialParticleCount: 12, emitterShape: 0, emitInsideShape: 1, simulateGravity: 1, simulateAirResistance: 1 },
    floats: {
      lifetime: [1.2], lifetimeVariance: [0.4], initialVelocity: [0, 0, 2], initialVelocityVariance: [1, 1, 0.5],
      emitterScaleFactor: [1, 1, 1], emitterAngularSpread: [0.6], initialSize: [0.1], initialSizeVariance: [0.02],
      particleRotationRate: [10, 40], airResistance: [0.3], globalVelocityScale: [1], noiseFieldRadius: [5], noiseFieldScale: [0.7],
    },
    properties: {
      emissionRate: { constant: 30 }, emissionRadius: { constant: 0.2 }, emissionVelocityScaleProperty: { constant: 1 },
      gravityMultiplier: { constant: 1 }, noiseStrengthMultiplier: { constant: 0.5 },
      overallInstanceScale: { constant: 1 }, overallInstanceScale2: { constant: 1 }, instanceScaleX: { constant: 1 }, instanceScaleY: { constant: 1 },
    },
    ...over,
  } as unknown as GeneratorParticles
  return { particles, duration: [0, 0.8], delay: [0], maxLifetime: 2 } as unknown as GeneratorEntry
}

const row: PlayRow = { origin: [1, 2, 3], q: [0, 0, Math.sin(0.3), Math.cos(0.3)], seed: 12345, ageScale: 1, scaleA: 1, scaleB: 1, cam: 0, window: 0.8, start: 10 }

function compare(g: GeneratorEntry, steps: Array<[number, number]>): number {
  const packed = packGenerator(g.particles)
  const s = newRowState(64)
  for (const [from, to] of steps) gpuRowTwin(g.particles, packed, row, s, from, to)
  const ref = cpuRowReference(g, row, steps)
  let worst = 0, live = 0
  for (let k = 0; k < 64; k++) {
    const a = s.posAge[k * 4 + 3]
    const p = ref.get(k)
    expect(a >= 0 && a <= 1, `slot ${k} liveness`).toBe(!!p)
    if (!p) continue
    live++
    worst = Math.max(worst, Math.abs(s.posAge[k * 4] - p.pos.x), Math.abs(s.posAge[k * 4 + 1] - p.pos.y), Math.abs(s.posAge[k * 4 + 2] - p.pos.z),
      Math.abs(a - p.age), Math.abs(s.velRot[k * 4] - p.vel.x), Math.abs(s.velRot[k * 4 + 2] - p.vel.z))
  }
  expect(live).toBeGreaterThan(0)
  return worst
}

/** compareLoop: the twin over `steps` against the CPU reference over `refSteps` (a looping row: window Infinity). */
function compareLoop(g: GeneratorEntry, steps: Array<[number, number]>, refSteps: Array<[number, number]> = steps): { worst: number; live: number } {
  const loopRow: PlayRow = { ...row, window: Infinity }
  const cap = genGpuCap(g.particles)
  const packed = packGenerator(g.particles)
  const s = newRowState(cap)
  for (const [from, to] of steps) gpuRowTwin(g.particles, packed, loopRow, s, from, to)
  const ref = cpuRowReference(g, loopRow, refSteps)
  let worst = 0, live = 0
  for (let k = 0; k < cap; k++) {
    const a = s.posAge[k * 4 + 3]
    const p = ref.get(k)
    expect(a >= 0 && a <= 1, `slot ${k} liveness`).toBe(!!p)
    if (!p) continue
    live++
    worst = Math.max(worst, Math.abs(s.posAge[k * 4] - p.pos.x), Math.abs(s.posAge[k * 4 + 1] - p.pos.y), Math.abs(s.posAge[k * 4 + 2] - p.pos.z),
      Math.abs(a - p.age), Math.abs(s.velRot[k * 4] - p.vel.x), Math.abs(s.velRot[k * 4 + 2] - p.vel.z))
  }
  return { worst, live }
}

describe('genGpuStep3d looping plays', () => {
  it('a loop emits the burst then n every d dispatches at any age (30/s: 1 every 2)', () => {
    const e = emissionOf(gen().particles, true)
    expect(e.loop).toEqual({ n: 1, d: 2 })
    expect(emittedBy(e, 0, Infinity)).toBe(12)
    expect(emittedBy(e, 1, Infinity)).toBe(12 + 30)
    expect(emittedBy(e, 600, Infinity)).toBe(12 + 18000)
    expect(occupantAt(e, Infinity, 5, 600)).toBe(5 + 64 * Math.floor((12 + 18000 - 1 - 5) / 64))
    expect(birthDispatch(e, Infinity, 12 + 29)).toBe(60)
    expect(capBinds(e, Infinity)).toBe(false)
    expect(playEnd(gen(), true)).toBe(Infinity)
    expect(seekSteps(gen(), Infinity, true)).toBeLessThan(60)
  })

  it('a loop played frame by frame for 4 s matches the CPU reference', () => {
    const frames: Array<[number, number]> = [[-1, 0]]
    for (let t = 0; t < 4; t += 1 / 60) frames.push([t, t + 1 / 60])
    const { worst, live } = compareLoop(gen(), frames)
    expect(live).toBeGreaterThan(20)
    expect(worst).toBeLessThan(2e-4)
  })

  it('a seek deep into a loop (37.3 s) lands on the CPU reference re-simulated from its start', () => {
    const { worst, live } = compareLoop(gen(), [[-1, 37.3]])
    expect(live).toBeGreaterThan(20)
    expect(worst).toBeLessThan(2e-4)
  })

  it('played 2 s then seeked to 20.5 s: the same as the reference re-simulated to 20.5 s', () => {
    const frames: Array<[number, number]> = [[-1, 0]]
    for (let t = 0; t < 2; t += 1 / 60) frames.push([t, t + 1 / 60])
    frames.push([-1, 20.5])
    const { worst, live } = compareLoop(gen(), frames, [[-1, 20.5]])
    expect(live).toBeGreaterThan(20)
    expect(worst).toBeLessThan(2e-4)
  })

  it('loops stay on the CPU when the rate is a curve or the slot chain binds', () => {
    expect(genGpuLoopReasons(gen().particles)).toEqual([])
    expect(genGpuLoopReasons(gen({ properties: { emissionRate: { input: 0, function: 0 } } } as unknown as Partial<GeneratorParticles>).particles)).toEqual(['loopRateCurve'])
    expect(genGpuLoopReasons(gen({}, 24).particles)).toEqual(['loopCapBinds'])
  })
})

describe('genGpuStep3d', () => {
  it('the twin matches the CPU reference stepped frame by frame (within 2e-4)', () => {
    const frames: Array<[number, number]> = [[-1, 0]]
    for (let t = 0; t < 1.5; t += 1 / 60) frames.push([t, t + 1 / 60])
    expect(compare(gen(), frames)).toBeLessThan(2e-4)
  })

  it('a seek re-simulates from the start and lands on the same state', () => {
    expect(compare(gen(), [[-1, 1.1]])).toBeLessThan(2e-4)
  })

  it('a seek deep into a long play marks dead slots without stepping and still matches the CPU', () => {
    const g = gen({}, 256) // 12 + 30 x 3 = 102 emitted: the cap does not bind, the shortcut applies
    ;(g as unknown as { duration: number[] }).duration = [0, 3]
    const long = { ...row, window: 3 }
    expect(capBinds(emissionOf(g.particles), 3)).toBe(false)
    const packed = packGenerator(g.particles)
    const s = newRowState(256)
    gpuRowTwin(g.particles, packed, long, s, -1, 3.4)
    const ref = cpuRowReference(g, long, [[-1, 3.4]])
    let live = 0, dead = 0
    for (let k = 0; k < 256; k++) {
      if (s.posAge[k * 4 + 3] > 1) dead++
      const p = ref.get(k)
      const a = s.posAge[k * 4 + 3]
      expect(a >= 0 && a <= 1, `slot ${k}`).toBe(!!p)
      if (!p) continue
      live++
      expect(Math.abs(s.posAge[k * 4] - p.pos.x)).toBeLessThan(2e-4)
      expect(Math.abs(s.posAge[k * 4 + 2] - p.pos.z)).toBeLessThan(2e-4)
    }
    expect(live).toBeGreaterThan(0)
    expect(dead).toBeGreaterThan(50) // the early particles, marked dead without stepping
  })

  it('a seek re-simulates at most the lifetime in steps, whatever the play age (cap not binding)', () => {
    const g = gen({}, 4096)
    ;(g as unknown as { duration: number[] }).duration = [0, 10]
    const e = emissionOf(g.particles)
    expect(capBinds(e, 10)).toBe(false)
    const life = 1.2
    expect(seekSteps(g, 10)).toBe(seekSteps(g, 1000))
    expect(seekSteps(g, 10)).toBeLessThanOrEqual(Math.ceil((life + 3 / 30) * 30) + 2)
    // freshPlan: particles emitted long ago are dead without stepping; recent ones step from birth.
    expect(freshPlan(e, 10, 12, 9, life).state).toBe('dead')
    const recent = freshPlan(e, 10, emittedBy(e, 8.5, 10), 9, life) // born just after 8.5 s
    expect(recent.state).toBe('step')
    expect(9 - (recent.k - 1) / 30).toBeLessThan(life + 3 / 30)
    expect(freshPlan(e, 10, 4000, 9, life).state).toBe('unborn')
  })

  it('local space with the noise field, still emitter, 30 steps: every step within 2e-4 (the age-0 spawn tie)', () => {
    const g = gen({}, 64)
    g.particles.ints!.localSpaceSimulation = 1
    const packed = packGenerator(g.particles)
    const s = newRowState(64)
    const frames: Array<[number, number]> = [[-1, 0]]
    for (let i = 0; i < 30; i++) frames.push([i / 30, (i + 1) / 30])
    // Before the fix, slot 9 (the burst) parted at step 1 by 5.2e-4 and grew to 1.8e-2 by step 29.
    for (let i = 0; i < frames.length; i++) {
      gpuRowTwin(g.particles, packed, row, s, frames[i][0], frames[i][1])
      const ref = cpuRowReference(g, row, frames.slice(0, i + 1))
      let worst = 0, at = -1
      for (const [k, p] of ref) {
        const d = Math.max(Math.abs(s.posAge[k * 4] - p.local.x), Math.abs(s.posAge[k * 4 + 1] - p.local.y), Math.abs(s.posAge[k * 4 + 2] - p.local.z))
        if (d > worst) { worst = d; at = k }
      }
      expect(worst, `step ${i} slot ${at}`).toBeLessThan(2e-4)
    }
  })

  it.each([[false, 2e-4], [true, 2e-4]])('local space: a moving, turning emitter carries its particles, frame by frame and on a seek (noise %s)', (noise, tol) => {
    const g = gen()
    if (!noise) g.particles.floats!.noiseFieldRadius = [0]
    g.particles.ints!.localSpaceSimulation = 1
    g.particles.ints!.billboardInLocalSpace = 1
    expect(genGpuReasons(g.particles)).toEqual([])
    const packed = packGenerator(g.particles)
    const at = (t: number): PlayRow => {
      const a = 0.3 + t * 1.7
      return { ...row, origin: [1 + 2 * t, 2 - t, 3 + 0.5 * t], q: [0, Math.sin(a / 2) * 0.6, Math.sin(a / 2) * 0.8, Math.cos(a / 2)] }
    }
    const frames: Array<[number, number, PlayRow]> = [[-1, 0, at(0)]]
    for (let t = 0; t < 1.5; t += 1 / 60) frames.push([t, t + 1 / 60, at(t + 1 / 60)])
    const s = newRowState(64)
    for (const [from, to, r] of frames) gpuRowTwin(g.particles, packed, r, s, from, to)
    const ref = cpuRowReference(g, row, frames)
    const last = frames[frames.length - 1][2]
    const qv = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(new THREE.Quaternion(...last.q))
    let worst = 0, live = 0
    for (let k = 0; k < 64; k++) {
      const p = ref.get(k)
      expect(s.posAge[k * 4 + 3] >= 0 && s.posAge[k * 4 + 3] <= 1, `slot ${k}`).toBe(!!p)
      if (!p) continue
      live++
      // The GPU keeps the offset (the CPU's p.local); the draw places it with the current emitter (p.pos).
      const w = qv(s.posAge[k * 4], s.posAge[k * 4 + 1], s.posAge[k * 4 + 2]).add(new THREE.Vector3(...last.origin))
      worst = Math.max(worst, w.distanceTo(p.pos), Math.abs(s.posAge[k * 4] - p.local.x), Math.abs(s.velRot[k * 4 + 2] - p.vel.z))
    }
    expect(live).toBeGreaterThan(0)
    expect(worst).toBeLessThan(tol)
    // A seek: re-simulated from the start under the current emitter, as the CPU re-simulates.
    const s2 = newRowState(64)
    gpuRowTwin(g.particles, packed, last, s2, -1, 1.1)
    const ref2 = cpuRowReference(g, last, [[-1, 1.1]])
    let worst2 = 0
    for (const [k, p] of ref2) worst2 = Math.max(worst2, Math.abs(s2.posAge[k * 4] - p.local.x), Math.abs(s2.posAge[k * 4 + 2] - p.local.z))
    expect(ref2.size).toBeGreaterThan(0)
    expect(worst2).toBeLessThan(2e-4)
  })

  it('emission per dispatch (step 0): the floored fraction is dropped at each emitting tick', () => {
    const g = gen()
    g.particles.properties!.emissionRate = { constant: 45 }
    const e = emissionOf(g.particles)
    const c = emissionTable(e, 0.8)
    // 45/s on a 1/60 s grid: tick 1 floors 0.75 to 0, tick 2 emits floor(1.5) = 1 and drops 0.5: 30/s.
    expect([...c.slice(0, 7)].map((v) => v - e.initial)).toEqual([0, 0, 1, 1, 2, 2, 3])
    expect(c[48] - e.initial).toBe(23) // ticks 0..47 are inside the 0.8 s window (48/60 is not)
    expect(emittedBy(e, 2 / 60 - 1e-9, 0.8)).toBe(e.initial + 1) // step 0's floor(age / GEN_DISPATCH + 1e-6)
  })

  // A rate curve on the system age that drops to 0 at 0.4 s: 60 x clamp(1 - 2.5 age).
  const curve = () => {
    const g = gen()
    g.particles.functions = [{ type: 4, domainMax: 1, rangeMin: 0, rangeMax: 60, flags: 8, exclusionMin: 0, exclusionMax: 0, coefs: [-2.5, 1, 0, 0, 0, 0, 0, 0] }]
    g.particles.properties!.emissionRate = { input: 0, function: 0 }
    return g
  }

  it('a rate curve on the system age is tabulated; births stop where it drops to 0', () => {
    const g = curve()
    expect(genGpuReasons(g.particles)).toEqual([])
    const e = emissionOf(g.particles)
    const c = emissionTable(e, 0.8)
    expect(c[24]).toBeGreaterThan(e.initial)
    expect(c[48]).toBe(c[24]) // nothing after 0.4 s
    expect(playEnd(g)).toBeLessThan(0.4 + 1.2 + 2 / 30) // ends with the last birth, not the window
    // A rate on a per-play input (input 3, scale A) cannot be one table: CPU.
    g.particles.properties!.emissionRate = { input: 3, function: 0 }
    expect(genGpuReasons(g.particles)).toEqual(['emissionRateInput'])
  })

  it('a rate curve: the twin holds the CPU frame by frame and on a seek (within 2e-4)', () => {
    expect(compare(curve(), (() => { const f: Array<[number, number]> = [[-1, 0]]; for (let t = 0; t < 1.0; t += 1 / 60) f.push([t, t + 1 / 60]); return f })())).toBeLessThan(2e-4)
    expect(compare(curve(), [[-1, 1.1]])).toBeLessThan(2e-4)
    expect(compare(curve(), [[-1, 0.3]])).toBeLessThan(2e-4)
  })

  it('the cap binds by the slot chain the same on both sides', () => {
    expect(compare(gen({}, 16), [[-1, 0.9]])).toBeLessThan(2e-4)
  })

  it('CPU work per frame and per seek does not touch particles: O(rows), one pass per generator', () => {
    const iters: number[] = []
    for (const maxCount of [8, 512]) {
      const sch = new GenGpuSchedule(gen({}, maxCount), 6)
      for (let i = 0; i < 4; i++) sch.startPlay({ ...row, start: 10 + i * 0.1 })
      expect(sch.rowWrites).toBe(4)
      sch.loopIters = 0
      const before = genGpuStats.passes
      for (let f = 0; f < 60; f++) expect(sch.frame(10.5 + f / 60)).not.toBeNull()
      const seek = sch.frame(10.2)
      expect(seek?.reset).toBe(true)
      expect(genGpuStats.passes - before).toBe(61) // one pass per frame for all its plays
      expect(sch.rowWrites).toBe(4) // no row writes per frame or per seek
      iters.push(sch.loopIters)
    }
    expect(iters[0]).toBe(iters[1]) // the same CPU work at 8 and 512 slots
    expect(iters[0]).toBe(61 * 6)
  })

  it('no live row: no pass; a play past the rows evicts and counts', () => {
    const sch = new GenGpuSchedule(gen(), 2)
    expect(sch.frame(5)).toBeNull()
    const ev = genGpuStats.evicted
    for (let i = 0; i < 3; i++) sch.startPlay({ ...row, start: 10 })
    expect(genGpuStats.evicted - ev).toBe(1)
  })

  it('the pass and draw use no GLSL ES 3.00 reserved word as a name (ANGLE refuses the program)', () => {
    // A parameter named `input` kept the pass from compiling in every build since a147bf7a: the
    // pool drew nothing. The reserved words of GLSL ES 3.00 section 3.8 that read like names.
    const reserved = /\b(input|output|sample|filter|active|common|partition|class|union|enum|typedef|template|this|resource|goto|inline|noinline|public|static|extern|external|interface|long|short|half|fixed|unsigned|superp|namespace|using|cast|sizeof)\s*[,;)=[]/
    expect(genStepFragment()).not.toMatch(reserved)
    expect(GEN_GPU_VERTEX).not.toMatch(reserved)
  })

  it('the pass keeps the size rule: every loop bounded by a uniform or a small literal of the update library', () => {
    expect(genStepFragment()).toContain('k < uMaxSteps')
    expect(genStepFragment()).not.toMatch(/uIn\.|uCam|uOrigin/)
    expect(genStepFragment()).toContain('floatBitsToUint')
    expect(GEN_DRAW_GLSL).toContain('float genDraw(uint playSeed, uint index, uint j)')
  })

  it('the GPU path takes the data max_count; the CPU pool stays at 512', () => {
    const g = gen({}, 2000)
    expect(genGpuCap(g.particles)).toBe(2000)
    expect(genGpuCpuCap(g.particles)).toBe(512)
    expect(new GenGpuSchedule(g, 1).cap).toBe(2000)
  })

  it('the pass has ONE evaluator call site, no literal-bound loop, and states its length', () => {
    const src = genStepFragment()
    const calls = (name: string) => (src.match(new RegExp(`\\b${name}\\(`, 'g')) ?? []).length - (src.match(new RegExp(`\\b(float|void) ${name}\\(`, 'g')) ?? []).length
    expect(calls('fnUnit')).toBe(1)
    expect(calls('propAll')).toBe(1)
    expect(src).not.toMatch(/\bprop\(/)
    expect(src).not.toMatch(/uniform vec4 uProp\[/)
    expect(src).not.toMatch(/for \([^;]*;[^;]*<\s*\d/) // every loop bound is a uniform or a variable
    const lines = src.split('\n').length
    console.info(`genStepFragment: ${src.length} chars, ${lines} lines`)
    // 400 until the depth collision (depthCollide, about 60 straight-line lines, no loop) joined the pass.
    expect(lines).toBeLessThan(480)
  })

  it('the draw program evaluates no property and reads split film time', () => {
    expect(GEN_GPU_VERTEX).not.toMatch(/fnUnit|propAll|pfValue/)
    expect(GEN_GPU_VERTEX).toContain('uSToI')
    console.info(`GEN_GPU_VERTEX: ${GEN_GPU_VERTEX.length} chars, ${GEN_GPU_VERTEX.split('\n').length} lines`)
  })

  it('split film time keeps sub-millisecond ages late in a match', () => {
    const [ti, tf] = splitTime(1799.123456)
    const [si, sf] = splitTime(1799.1)
    expect(Math.abs((Math.fround(ti) - Math.fround(si)) + (Math.fround(tf) - Math.fround(sf)) - 0.023456)).toBeLessThan(1e-6)
  })

  it('genDraw is in [0, 1) and keyed by every argument', () => {
    const a = genDraw(1, 2, 3)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThan(1)
    expect(genDraw(1, 2, 4)).not.toBe(a)
    expect(genDraw(1, 3, 3)).not.toBe(a)
    expect(genDraw(2, 2, 3)).not.toBe(a)
  })
})
