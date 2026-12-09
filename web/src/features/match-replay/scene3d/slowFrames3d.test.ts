// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { PASS_COST_NAMES, PROFILE_STEPS } from './renderProfile3d'
import { SlowFrameRing, SLOW_GAP_MS, SLOW_MS, type SlowFrameInput } from './slowFrames3d'

/** A frame's numbers below every threshold: the counters only. */
function calm(at: number): SlowFrameInput {
  return { at, ms: 8, gap: 16, steps: new Float32Array(PROFILE_STEPS.length), passes: null, tick: false, metered: false, programs: 10, newPrograms: 0, textures: 200, newTextures: 0, calls: 812, film: 30, seeked: false }
}

/** A slow frame's numbers. The `steps` array is built per call: the record COPIES it into its
 * own slot, and a shared array would be rewritten by the next record. */
function slow(at: number, ms: number, gap: number): SlowFrameInput {
  const steps = new Float32Array(PROFILE_STEPS.length).fill(1)
  steps[2] = ms - 5 // `act` is the long step
  return { at, ms, gap, steps, passes: null, tick: true, metered: false, programs: 11, newPrograms: 1, textures: 205, newTextures: 5, calls: 900, film: 31, seeked: false }
}

describe('SlowFrameRing — the record', () => {
  it('records nothing below both thresholds: the counters count, the ring stays empty', () => {
    const ring = new SlowFrameRing()
    ring.record(calm(0))
    ring.record(calm(16.7))
    expect(ring.frames).toBe(2)
    expect(ring.slow).toBe(0)
    expect(ring.summary().count).toBe(0)
  })

  it('records a frame over the ms threshold, and one over the gap threshold alone', () => {
    const ring = new SlowFrameRing()
    ring.record(slow(1000, 21, 16.7)) // over ms (21 > 20), the gap is calm
    expect(ring.slow).toBe(1)
    const rec = ring.last()[0]
    expect(rec.ms).toBe(21)
    expect(rec.gap).toBe(16.7)
    expect(rec.steps).toEqual([1, 1, 16, 1, 1, 1])
    expect(rec.tick).toBe(true)
    expect(rec.newPrograms).toBe(1)
    ring.record({ ...calm(1016.7), gap: SLOW_GAP_MS + 0.1 }) // the frame itself is calm, the browser withheld it
    expect(ring.slow).toBe(2)
    expect(ring.last()[0].gap).toBe(SLOW_GAP_MS + 0.1)
    expect(ring.last()[0].ms).toBe(8)
    // The first record's `act` step was copied, not borrowed (its steps array is not rewritten).
    expect(ring.last()[1].steps).toEqual([1, 1, 16, 1, 1, 1])
  })

  it('writes nothing at exactly the threshold (the record is over it)', () => {
    const ring = new SlowFrameRing()
    ring.record({ ...calm(0), ms: SLOW_MS })
    ring.record({ ...calm(10), gap: SLOW_GAP_MS })
    expect(ring.slow).toBe(0)
  })

  it('keeps the last 50 records, newest first, and `clear` empties the ring but not the counters', () => {
    const ring = new SlowFrameRing()
    expect(ring.last().length).toBe(50)
    for (let i = 0; i < 60; i++) ring.record(slow(1000 + i * 16.7, 30, 16.7))
    expect(ring.slow).toBe(60)
    expect(ring.summary().count).toBe(50)
    const last = ring.last()
    // The 50 records held are the last 50 of the 60, newest first: the newest is frame 59.
    expect(last[0].at).toBe(1000 + 59 * 16.7)
    expect(last[49].at).toBe(1000 + 10 * 16.7)
    expect(ring.frames).toBe(60)
    ring.clear()
    expect(ring.summary().count).toBe(0)
    expect(ring.frames).toBe(60) // the counters keep counting
    expect(ring.slow).toBe(60)
    // The first record after the clear is the newest again.
    ring.record(slow(9000, 30, 16.7))
    expect(ring.summary().count).toBe(1)
    expect(ring.last()[0].at).toBe(9000)
  })

  it('copies the pass times into the record, in order, and drops them when the frame has none', () => {
    const ring = new SlowFrameRing()
    const passes = new Array<number>(PASS_COST_NAMES.length).fill(0.5)
    passes[PASS_COST_NAMES.indexOf('scene')] = 7
    ring.record({ ...slow(1000, 30, 16.7), passes })
    expect(ring.last()[0].passes).toEqual(passes)
    ring.record({ ...slow(1016.7, 30, 16.7), passes: null })
    expect(ring.last()[0].passes).toBeNull()
    // The next record with passes reuses the given-up array (no new allocation per record).
    ring.record({ ...slow(1033.4, 30, 16.7), passes })
    expect(ring.last()[0].passes).toEqual(passes)
  })
})

describe('SlowFrameRing — the summary', () => {
  it('gives the shares and the means of each step and pass over a hand-made set', () => {
    const ring = new SlowFrameRing()
    const tick = (at: number, seeked: boolean, passes: number[] | null): SlowFrameInput => ({
      at, ms: 30, gap: 16.7,
      steps: new Float32Array(PROFILE_STEPS.length).fill(1),
      passes, tick: true, metered: false, programs: 10, newPrograms: 0,
      textures: 200, newTextures: 0, calls: 812, film: 30, seeked,
    })
    const withPasses = (sceneMs: number): number[] => {
      const p = new Array<number>(PASS_COST_NAMES.length).fill(0)
      p[PASS_COST_NAMES.indexOf('scene')] = sceneMs
      return p
    }
    ring.record(tick(1000, true, withPasses(10))) // tick, seeked, scene 10 ms
    ring.record(tick(1016.7, false, withPasses(20))) // tick, scene 20 ms
    ring.record({ ...tick(1033.4, false, null), tick: false, newTextures: 3 }) // no tick, a texture upload, no passes
    const sum = ring.summary()
    expect(sum.count).toBe(3)
    expect(sum.shares.tick).toBeCloseTo(2 / 3)
    expect(sum.shares.metered).toBe(0)
    expect(sum.shares.newPrograms).toBe(0)
    expect(sum.shares.newTextures).toBeCloseTo(1 / 3)
    expect(sum.shares.seeked).toBeCloseTo(1 / 3)
    // Every step ran 1 ms in every record.
    for (const mean of sum.steps) expect(mean).toBe(1)
    // The pass mean is over the two records that have passes alone: the scene's mean is (10 + 20) / 2.
    expect(sum.passes).not.toBeNull()
    expect(sum.passes![PASS_COST_NAMES.indexOf('scene')]).toBeCloseTo(15)
    expect(sum.passes![PASS_COST_NAMES.indexOf('ao')]).toBe(0)
  })
})
