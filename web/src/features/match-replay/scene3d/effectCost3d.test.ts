// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COST_WINDOW, costEnd, costFrameEnd, costReset, costRow, costStart, effectCostFrames, effectCosts, setCostMeasuring } from './effectCost3d'

afterEach(() => {
  vi.restoreAllMocks()
  costReset()
  setCostMeasuring(false)
})

/** One frame: each call of `calls` is [row, ms, particles, visible?, distance?]. */
function frame(calls: [ReturnType<typeof costRow>, number, number?, boolean?, number?][]): void {
  setCostMeasuring(true)
  let now = 1000
  const spy = vi.spyOn(performance, 'now')
  for (const [row, ms, particles, visible, distance] of calls) {
    spy.mockReturnValueOnce(now).mockReturnValueOnce(now + ms)
    const start = costStart()
    costEnd(row, start, particles, visible, distance)
    now += ms + 1
  }
  spy.mockRestore()
  costFrameEnd()
}

describe('effectCost3d', () => {
  it('does nothing while measuring is off', () => {
    setCostMeasuring(false)
    const spy = vi.spyOn(performance, 'now')
    expect(costStart()).toBe(0)
    costEnd(costRow('T', 'off'), 0, 5)
    expect(spy).not.toHaveBeenCalled()
  })

  it('returns the same row for the same layer and effect', () => {
    expect(costRow('T', 'same')).toBe(costRow('T', 'same'))
  })

  it('means each row over the window and ranks by ms', () => {
    const a = costRow('T', 'a', 'first')
    const b = costRow('T', 'b')
    frame([[a, 2, 10, true, 5], [a, 2, 10, false, 15], [b, 1, 3]])
    frame([[b, 1, 3]])
    const rows = effectCosts(100).filter((r) => r.layer === 'T')
    expect(effectCostFrames()).toBe(2)
    expect(rows.map((r) => r.effect)).toEqual(['a', 'b', 'off', 'same'])
    const ra = rows[0]
    expect(ra.ms).toBeCloseTo(2) // 4 ms over 2 frames
    expect(ra.plays).toBeCloseTo(1)
    expect(ra.particles).toBeCloseTo(10)
    expect(ra.visible).toBeCloseTo(0.5)
    expect(ra.frames).toBe(1)
    expect(ra.distance).toBeCloseTo(10)
    expect(ra.label).toBe('first')
    const rb = rows[1]
    expect(rb.ms).toBeCloseTo(1)
    expect(rb.visible).toBeNull()
    expect(rb.distance).toBeNull()
    expect(rb.frames).toBe(2)
  })

  it('keeps only the last COST_WINDOW frames', () => {
    const c = costRow('T', 'window')
    frame([[c, 5]])
    for (let i = 0; i < COST_WINDOW; i++) frame([[c, 1]])
    const row = effectCosts(100).find((r) => r.effect === 'window')!
    expect(effectCostFrames()).toBe(COST_WINDOW)
    expect(row.ms).toBeCloseTo(1)
    expect(row.frames).toBe(COST_WINDOW + 1)
  })

  it('resets every row', () => {
    const d = costRow('T', 'reset')
    frame([[d, 3, 4]])
    costReset()
    const row = effectCosts(100).find((r) => r.effect === 'reset')!
    expect(row.ms).toBe(0)
    expect(row.frames).toBe(0)
    expect(effectCostFrames()).toBe(0)
  })
})
