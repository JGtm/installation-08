// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { engagedAt, engagementFrames } from './teamMarks3d'

describe('engagementFrames', () => {
  it('lists, per slot, the frames it took damage or dealt it, sorted; self-damage counts once', () => {
    const frames = engagementFrames([{ t: 30, slot: 1, by: 2 }, { t: 10, slot: 2, by: 1 }, { t: 20, slot: 3, by: 3 }, { t: 5, slot: 4 }])
    expect(frames.get(1)).toEqual([10, 30])
    expect(frames.get(2)).toEqual([10, 30])
    expect(frames.get(3)).toEqual([20])
    expect(frames.get(4)).toEqual([5])
  })
})

describe('engagedAt', () => {
  const frames = [10, 50]
  it('is on from a damage frame for the window, off before it and after', () => {
    expect(engagedAt(frames, 9, 20)).toBe(false)
    expect(engagedAt(frames, 10, 20)).toBe(true)
    expect(engagedAt(frames, 29, 20)).toBe(true)
    expect(engagedAt(frames, 30, 20)).toBe(false)
    expect(engagedAt(frames, 55, 20)).toBe(true)
  })
  it('is off for a slot with no damage', () => {
    expect(engagedAt(undefined, 10, 20)).toBe(false)
    expect(engagedAt([], 10, 20)).toBe(false)
  })
})
