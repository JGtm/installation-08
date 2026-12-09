// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { ExposureStep, IdleDraw, exposureKey, sameKeyValue } from './idleDraw'

describe('exposureKey — the exposure in the view key', () => {
  it('holds still under the auto exposure jitter of a still picture (pkg85: 8e-5 around 0.8471)', () => {
    expect(exposureKey(0.8471000625680261)).toBe(exposureKey(0.8470999785444725))
    expect(exposureKey(0.8471)).toBe(exposureKey(0.8471 + 8e-5))
  })
  it('moves for a visible exposure change (a 1 % step)', () => {
    expect(exposureKey(0.8471 * 1.01)).not.toBe(exposureKey(0.8471))
  })
  it('lets a paused view rest while the exposure jitters', () => {
    const g = new IdleDraw(1000)
    let e = 0.8471
    // As Replay3DView's loop: a frame is drawn (and reported) only when shouldDraw says so.
    let drawnFrames = 0
    for (let t = 0; t <= 3000; t += 16) {
      e += (t / 16) % 2 ? 7e-5 : -7e-5
      if (!g.shouldDraw(10)) continue
      drawnFrames++
      g.drawn(10, [exposureKey(e)], t)
    }
    expect(g.shouldDraw(10)).toBe(false)
    expect(drawnFrames).toBeLessThan(70)
  })
  it('is 0 for no exposure', () => {
    expect(exposureKey(0)).toBe(0)
    expect(exposureKey(Number.NaN)).toBe(0)
  })
})

describe('IdleDraw — a still paused view stops drawing', () => {
  it('rests once film and view hold still for the settle time, and draws again when the film moves', () => {
    const g = new IdleDraw(1000)
    g.drawn(10, [1, 2], 0)
    g.drawn(10, [1, 2], 500)
    expect(g.shouldDraw(10)).toBe(true)
    g.drawn(10, [1, 2], 1000)
    expect(g.isResting).toBe(true)
    expect(g.shouldDraw(10)).toBe(false)
    expect(g.shouldDraw(11)).toBe(true)
  })

  it('a moving camera (view key) never rests', () => {
    const g = new IdleDraw(1000)
    for (let t = 0; t <= 3000; t += 100) g.drawn(10, [t], t)
    expect(g.isResting).toBe(false)
  })

  it('playing (the film frame moving) never rests', () => {
    const g = new IdleDraw(1000)
    for (let t = 0; t <= 3000; t += 100) g.drawn(t / 100, [1], t)
    expect(g.shouldDraw(31)).toBe(true)
    expect(g.isResting).toBe(false)
  })

  it('wake draws again and waits a whole settle time before resting', () => {
    const g = new IdleDraw(1000)
    g.drawn(10, [1], 0)
    g.drawn(10, [1], 1000)
    expect(g.shouldDraw(10)).toBe(false)
    g.wake(5000)
    expect(g.shouldDraw(10)).toBe(true)
    g.drawn(10, [1], 5100)
    expect(g.isResting).toBe(false)
    g.drawn(10, [1], 6000)
    expect(g.isResting).toBe(true)
  })
})

describe('ExposureStep — the view key exposure held on a step edge', () => {
  // An exposure settled on a step's edge: log2(e) x 256 = 220.5 (about 1.8164), with the still
  // picture's jitter of 7e-5 (pkg85 measured up to 8e-5) on top.
  const edge = 2 ** (220.5 / 256)
  const jitter = (t: number) => edge + ((t / 16) % 2 ? 7e-5 : -7e-5)

  it('plain rounding flips on the edge every frame (the pkg93 soak: paused views at 78-81 % GPU)', () => {
    expect(exposureKey(jitter(0))).not.toBe(exposureKey(jitter(16)))
  })
  it('the held step does not move under the jitter, so a paused view on the edge rests', () => {
    const step = new ExposureStep()
    const g = new IdleDraw(1000)
    let drawnFrames = 0
    for (let t = 0; t <= 3000; t += 16) {
      if (!g.shouldDraw(10)) continue
      drawnFrames++
      g.drawn(10, [step.key(jitter(t))], t)
    }
    expect(g.shouldDraw(10)).toBe(false)
    expect(drawnFrames).toBeLessThan(70)
  })
  it('moves at once for a visible change (1 %) and back', () => {
    const step = new ExposureStep()
    const a = step.key(0.8471)
    const b = step.key(0.8471 * 1.01)
    expect(b).not.toBe(a)
    expect(step.key(0.8471)).toBe(a)
  })
  it('is 0 for no exposure', () => {
    expect(new ExposureStep().key(0)).toBe(0)
  })
})

describe('IdleDraw.state — what kept the view awake', () => {
  it('names the view key slot that moved last, with its values, and the wakes', () => {
    const g = new IdleDraw(1000)
    g.drawn(10, [1, 2, 3], 0)
    g.drawn(10, [1, 2, 4], 100)
    g.wake(150)
    expect(g.state(200)).toMatchObject({ resting: false, moves: 1, wakes: 1, moved: 2, from: 3, to: 4 })
    g.drawn(11, [1, 2, 4], 300)
    expect(g.state(300)).toMatchObject({ moves: 2, moved: -1, from: 10, to: 11 })
  })
})
describe('IdleDraw — a camera matrix that creeps by float noise', () => {
  it('rests although an element moves by 1e-15 every frame (pkg95 Solitude soak)', () => {
    const idle = new IdleDraw(100)
    let v = -0.16112947290680713
    for (let t = 0; t <= 300; t += 16) {
      if (idle.shouldDraw(7)) idle.drawn(7, [v, 120.5, 1920, 1080, 12], t)
      v += 1.33e-15
    }
    expect(idle.isResting).toBe(true)
    expect(idle.state(300).moves).toBe(0)
  })

  it('still wakes on a change far below a visible one', () => {
    const idle = new IdleDraw(100)
    for (let t = 0; t <= 200; t += 16) if (idle.shouldDraw(7)) idle.drawn(7, [-0.161129, 120.5], t)
    expect(idle.isResting).toBe(true)
    // A real move wakes the view (input or a tool calls wake), and its next drawn key differs.
    idle.wake(210)
    idle.drawn(7, [-0.161129 + 1e-6, 120.5], 216)
    expect(idle.isResting).toBe(false)
    expect(idle.state(216).moved).toBe(0)
  })

  it('compares integers exactly and scales the tolerance with the value', () => {
    expect(sameKeyValue(1080, 1081)).toBe(false)
    expect(sameKeyValue(250.0000000001, 250)).toBe(true)
    expect(sameKeyValue(250.001, 250)).toBe(false)
  })
})