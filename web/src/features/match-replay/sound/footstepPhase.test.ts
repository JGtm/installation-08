// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * footstepPhase.test.ts — the foot plants of a phase clock, and the GLB strides the sound blends.
 */
import { describe, expect, it } from 'vitest'

import { mixStride, selectClips, type MotionInput } from '../scene3d/clipSelect3d'
import { newClipMix } from '../scene3d/clipSample3d'
import { NO_STANCES } from '../scene3d/lifePhase3d'
import { motionCatalog } from '../test/spartanClips'
import { LOCOMOTION_CLIPS, phaseAt, plantFrames, type PhaseClock } from './footstepPhase'

/** A clock whose phase rises linearly: `rate` cycles per frame over `frames` frames. */
function linear(rate: number, frames: number): PhaseClock {
  const pts = Array.from({ length: frames + 1 }, (_, i) => ({ t: i, x: i, y: 0, g: 0 }))
  return { pts, phases: pts.map((p) => p.t * rate) }
}

describe('plantFrames', () => {
  it('finds the left plant at each whole cycle and the right half a cycle later', () => {
    const plants = plantFrames(linear(0.1, 40), 0, 40)
    expect(plants.map((p) => p.foot)).toEqual(['right', 'left', 'right', 'left', 'right', 'left', 'right', 'left'])
    plants.forEach((p, i) => expect(p.frame).toBeCloseTo(5 * (i + 1), 6))
  })

  it('reads a half-open interval: a plant on `from` belongs to the previous one', () => {
    const clock = linear(0.1, 40)
    expect(plantFrames(clock, 5, 10).map((p) => p.frame.toFixed(6))).toEqual(['10.000000'])
    expect(plantFrames(clock, 0, 4.9)).toHaveLength(0)
  })

  it('no plant while the phase holds (standing still)', () => {
    const pts = Array.from({ length: 20 }, (_, i) => ({ t: i, x: 0, y: 0, g: 0 }))
    expect(plantFrames({ pts, phases: pts.map(() => 0.3) }, 0, 19)).toHaveLength(0)
  })

  it('splitting an interval finds the same plants (a seek hears what a play hears)', () => {
    const clock = { ...linear(0.07, 60), phases: Array.from({ length: 61 }, (_, i) => 0.07 * i + 0.01 * Math.sin(i)) }
    const whole = plantFrames(clock, 0, 60).map((p) => p.frame)
    const split = [...plantFrames(clock, 0, 23.5), ...plantFrames(clock, 23.5, 60)].map((p) => p.frame)
    expect(split.length).toBe(whole.length)
    split.forEach((f, i) => expect(f).toBeCloseTo(whole[i], 6))
    for (const f of whole) expect((phaseAt(clock, f) * 2) % 1 < 1e-6 || (phaseAt(clock, f) * 2) % 1 > 1 - 1e-6).toBe(true)
  })
})

describe('LOCOMOTION_CLIPS', () => {
  it('blends the same stride as the body\'s GLB catalog (the test catalog\'s GLB strides) in every direction and gait', () => {
    const glb = motionCatalog()
    const q = (speed: number, rel: number, stances = NO_STANCES): MotionInput => ({
      frame: 100, fps: 30, weapon: 'rifle', gait: { speed, rel, phase: 0 }, stances, events: { melee: [], grenade: [], reload: [], swaps: [] },
    })
    for (const speed of [0.3, 1, 1.6, 2.2, 3]) {
      for (const rel of [0, 30, 90, 160, -45, -120]) {
        const a = mixStride(selectClips(q(speed, rel), LOCOMOTION_CLIPS, newClipMix()))
        const b = mixStride(selectClips(q(speed, rel), glb, newClipMix()))
        // The test catalog rounds and gives the four diagonals the side stride (1.386); ours are the GLB's.
        expect(Math.abs(a - b)).toBeLessThan(0.08)
      }
    }
    const sprint = { ...NO_STANCES, sprint: [{ t0: 0, t1: 200 }] }
    expect(mixStride(selectClips(q(2.9, 0, sprint), LOCOMOTION_CLIPS, newClipMix()))).toBeCloseTo(1.6319, 4)
    const crouch = { ...NO_STANCES, crouch: [{ t0: 0, t1: 200 }] }
    expect(mixStride(selectClips(q(0.6, 90, crouch), LOCOMOTION_CLIPS, newClipMix()))).toBeCloseTo(0.6182, 4)
  })
})
