// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRE_GRADE,
  fullGradeChain,
  gameGradeCoordinate,
  gameGradeOutput,
  pqDecode,
  pqEncode,
  preGradeToneMap,
} from './gameTonemap3d'

describe('gameTonemap3d', () => {
  it('PQ encodes 100 nits (0.01 of 10000) to ~0.5081 and decodes back', () => {
    expect(pqEncode(0.01)).toBeCloseTo(0.5081, 3)
    expect(pqDecode(0.5081)).toBeCloseTo(0.01, 3)
    // Round-trip across the range.
    for (const c of [0, 1e-4, 0.01, 0.1, 0.5, 1]) {
      expect(pqDecode(pqEncode(c))).toBeCloseTo(c, 4)
    }
    expect(pqEncode(0)).toBe(0)
    expect(pqEncode(1)).toBeCloseTo(1, 4)
  })

  it('the pre-grade knee tone map is continuous at kneeStart and approaches kneeEnd', () => {
    const { kneeStart, kneeEnd } = DEFAULT_PRE_GRADE
    // Continuous at the knee: the two branches meet exactly.
    const eps = 1e-9
    const below = preGradeToneMap(kneeStart - eps, kneeStart, kneeEnd)
    const above = preGradeToneMap(kneeStart + eps, kneeStart, kneeEnd)
    expect(Math.abs(below - kneeStart)).toBeLessThan(1e-8)
    expect(Math.abs(above - kneeStart)).toBeLessThan(1e-6)
    expect(Math.abs(below - above)).toBeLessThan(1e-6)
    // Linear below the knee, monotone above, asymptotic to kneeEnd (the 1/e point).
    expect(preGradeToneMap(0.25, kneeStart, kneeEnd)).toBeCloseTo(0.25, 10)
    const atSpan = preGradeToneMap(kneeStart + (kneeEnd - kneeStart), kneeStart, kneeEnd)
    expect(atSpan).toBeCloseTo(kneeStart + (kneeEnd - kneeStart) * (1 - Math.exp(-1)), 10)
    expect(preGradeToneMap(100, kneeStart, kneeEnd)).toBeLessThanOrEqual(kneeEnd)
  })

  it('the Recharge LUT diagonal through the whole chain gives a non-black indoor shadow', () => {
    // Recharge's measured diagonal (SOLVED.md 3812-3861): LUT coordinate -> output, both sRGB-decoded
    // values of the strip's bytes. The LUT is PQ-encoded on both axes in the game's composite, so the
    // diagonal is read as (PQ in, PQ out). A coordinate of PQ(100 nits / 10000) ~ 0.508 sits at the
    // 0.516 grid point; a typical indoor shadow (~30-60 nits, PQ 0.44-0.47) sits between 0.387 and 0.516.
    const diag: [number, number][] = [
      [0, 0], [0.065, 0], [0.129, 0.027], [0.194, 0.12], [0.258, 0.216],
      [0.387, 0.423], [0.516, 0.624], [0.774, 0.888], [1, 1],
    ]
    const sampleDiag = (v: number): number => {
      if (v <= diag[0][0]) return diag[0][1]
      for (let i = 1; i < diag.length; i++) {
        const [x1, y1] = diag[i]
        const [x0, y0] = diag[i - 1]
        if (v <= x1) return y0 + ((y1 - y0) * (v - x0)) / (x1 - x0)
      }
      return diag[diag.length - 1][1]
    }
    const lut = (c: [number, number, number]): [number, number, number] => [
      sampleDiag(c[0]), sampleDiag(c[1]), sampleDiag(c[2]),
    ]

    const table = [0.005, 0.02, 0.05, 0.18, 0.5, 1, 4].map(v => [v, fullGradeChain(v, v, v, lut)[0]])
    console.log('Recharge grade table', table)
    expect(table[3][1]).toBeCloseTo(0.32, 1)
    expect(table[1][1]).toBeGreaterThan(0)
    expect(table[5][1]).toBeGreaterThan(0.9)
    expect(gameGradeCoordinate(1, 1, 1)[0]).toBeCloseTo(0.5081, 3)
    expect(gameGradeOutput(0)).toBe(0)
  })
})
