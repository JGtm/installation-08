// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { DARK_INK, LIGHT_INK, inkOn, parseColor } from './teamInk'

describe('inkOn', () => {
  it('keeps white on dark and saturated team colors', () => {
    for (const c of ['#3a3046', '#1f5fd1', '#c8102e', '#2e7d32', '#7b2fbf']) expect(inkOn(c)).toBe(LIGHT_INK)
  })
  it('turns dark on light team colors', () => {
    for (const c of ['#f5e63c', '#ffffff', '#7fe0ff', 'rgb(245, 230, 60)', '#fe0']) expect(inkOn(c)).toBe(DARK_INK)
  })
  it('falls back to white on a color it cannot read', () => {
    expect(inkOn('var(--x)')).toBe(LIGHT_INK)
  })
  it('parses hex and rgb()', () => {
    expect(parseColor('#abc')).toEqual([0xaa, 0xbb, 0xcc])
    expect(parseColor('#a1b2c3ff')).toEqual([0xa1, 0xb2, 0xc3])
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3])
  })
})
