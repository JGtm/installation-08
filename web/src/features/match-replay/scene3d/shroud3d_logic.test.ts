// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  frac,
  parallaxUV,
  poleMask,
  SHROUD_BUBBLE_RADIUS_U,
  SHROUD_CLOSE_MS,
  SHROUD_FORMATION_DELAY_S,
  SHROUD_OPEN_MS,
  shroudBubbleAt,
  shroudFormationAt,
  slideWave,
  sphereTangentFrame,
  wanderWave,
} from './shroud3d_logic'

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function cross(a: readonly number[], b: readonly number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function length(a: readonly number[]): number {
  return Math.sqrt(dot(a, a))
}

/** 100 ms per frame: the 7.5 s bubble is 75 frames. */
const FRAME_MS = 100

describe('shroudBubbleAt — the bubble over its published window', () => {
  it('stands only from its birth to its deletion', () => {
    expect(shroudBubbleAt(100, 175, 99, FRAME_MS)).toBeNull()
    expect(shroudBubbleAt(100, 175, 175.5, FRAME_MS)).toBeNull()
    expect(shroudBubbleAt(100, 175, 140, FRAME_MS)?.radius).toBe(SHROUD_BUBBLE_RADIUS_U)
  })

  it('swells after its birth and shrinks before its end', () => {
    const half = SHROUD_OPEN_MS / 2 / FRAME_MS
    expect(shroudBubbleAt(100, 175, 100, FRAME_MS)).toBeNull()
    expect(shroudBubbleAt(100, 175, 100 + half, FRAME_MS)?.radius).toBeCloseTo(SHROUD_BUBBLE_RADIUS_U / 2)
    expect(shroudBubbleAt(100, 175, 175 - SHROUD_CLOSE_MS / 2 / FRAME_MS, FRAME_MS)?.radius).toBeCloseTo(SHROUD_BUBBLE_RADIUS_U / 2)
  })

  it('is a function of the frame alone', () => {
    const a = shroudBubbleAt(100, 175, 120, FRAME_MS)
    shroudBubbleAt(100, 175, 160, FRAME_MS)
    expect(shroudBubbleAt(100, 175, 120, FRAME_MS)).toEqual(a)
  })

  it('the radius is the bubble\'s collision hull, not the 2D screen choice', () => {
    expect(SHROUD_BUBBLE_RADIUS_U).toBe(1.76)
  })
})

describe('shroudFormationAt — the material\'s Dissolve value over the bubble\'s window', () => {
  it('is fully dissolved (1) outside the window', () => {
    expect(shroudFormationAt(100, 175, 99, FRAME_MS, 0.25, 0.25)).toBe(1)
    expect(shroudFormationAt(100, 175, 176, FRAME_MS, 0.25, 0.25)).toBe(1)
  })

  it('ramps to 0 (fully formed) over the formation seconds, starting SHROUD_FORMATION_DELAY_S after birth', () => {
    expect(shroudFormationAt(100, 175, 100, FRAME_MS, 0.25, 0.25)).toBe(1)
    // Still fully dissolved through the delay itself: the opening ramp has not started yet.
    const delayFrames = (SHROUD_FORMATION_DELAY_S * 1000) / FRAME_MS
    expect(shroudFormationAt(100, 175, 100 + delayFrames, FRAME_MS, 0.25, 0.25)).toBe(1)
    const framesForHalf = delayFrames + (0.25 * 1000) / 2 / FRAME_MS
    expect(shroudFormationAt(100, 175, 100 + framesForHalf, FRAME_MS, 0.25, 0.25)).toBeCloseTo(0.5)
    expect(shroudFormationAt(100, 175, 100 + delayFrames + (0.25 * 1000) / FRAME_MS, FRAME_MS, 0.25, 0.25)).toBe(0)
  })

  it('ramps back to 1 over the dissolve seconds before the end', () => {
    const framesForHalf = (0.25 * 1000) / 2 / FRAME_MS
    expect(shroudFormationAt(100, 175, 175 - framesForHalf, FRAME_MS, 0.25, 0.25)).toBeCloseTo(0.5)
  })

  it('a zero duration opens instantly instead of dividing by zero', () => {
    expect(shroudFormationAt(100, 175, 100, FRAME_MS, 0, 0.25)).toBe(0)
    expect(Number.isFinite(shroudFormationAt(100, 175, 100, FRAME_MS, 0, 0))).toBe(true)
  })
})

describe('poleMask — the polar-cap replacement weight (section 5.6)', () => {
  it('is 0 at the equator and 1 at both poles, at the live steepness/pow (4, 4)', () => {
    expect(poleMask(0.5, 4, 4)).toBeCloseTo(0)
    expect(poleMask(0, 4, 4)).toBeCloseTo(1)
    expect(poleMask(1, 4, 4)).toBeCloseTo(1)
  })

  it('is symmetric about the equator', () => {
    expect(poleMask(0.2, 4, 4)).toBeCloseTo(poleMask(0.8, 4, 4))
  })
})

describe('parallaxUV — the tangent-space parallax offset (section 5.4)', () => {
  it('is the identity at zero depth', () => {
    expect(parallaxUV(0.3, 0.6, 1, -1, 0)).toEqual([0.3, 0.6])
  })

  it('shifts the UV against the parallax ratio, scaled by depth', () => {
    const [u, v] = parallaxUV(0.3, 0.6, 1, -1, 0.04)
    expect(u).toBeCloseTo(0.3 - 0.04)
    expect(v).toBeCloseTo(0.6 + 0.04)
  })
})

describe('sphereTangentFrame — the double-walled mesh\'s shared tangent space (2026-11-27 inside-view fix)', () => {
  it('is orthonormal: tangent and bitangent are unit length and orthogonal to the normal and each other', () => {
    for (const theta of [0.3, Math.PI / 2, 2.4]) {
      for (const phi of [0, 1.1, 4.2]) {
        const f = sphereTangentFrame(theta, phi)
        expect(length(f.normal)).toBeCloseTo(1)
        expect(length(f.tangent)).toBeCloseTo(1)
        expect(length(f.bitangent)).toBeCloseTo(1)
        expect(dot(f.tangent, f.normal)).toBeCloseTo(0)
        expect(dot(f.bitangent, f.normal)).toBeCloseTo(0)
        expect(dot(f.tangent, f.bitangent)).toBeCloseTo(0)
      }
    }
  })

  it('is right-handed for the OUTWARD normal: tangent x bitangent points along +normal', () => {
    const f = sphereTangentFrame(1.1, 0.7)
    const n = cross(f.tangent, f.bitangent)
    expect(dot(n, f.normal)).toBeGreaterThan(0)
  })

  it(
    'the SAME call (same theta, phi) is what both the outward and inward shell must use: tangent and ' +
      'bitangent do not depend on which way the shell\'s normal points, only its sign does (the fix: the old ' +
      'code derived the bitangent as handedness * cross(N, T), which silently flipped on the inward shell ' +
      'because N flips while the fixed handedness did not)',
    () => {
      const outward = sphereTangentFrame(1.4, 2.0)
      const inward = { ...outward, normal: outward.normal.map((v) => -v) as [number, number, number] }
      expect(inward.tangent).toEqual(outward.tangent)
      expect(inward.bitangent).toEqual(outward.bitangent)
      // Consequence, demonstrated numerically: a fixed handedness h=1 with cross(N, T) reproduces the
      // correct bitangent on the outward shell but its NEGATION on the inward one.
      const hCrossOutward = cross(outward.normal, outward.tangent)
      const hCrossInward = cross(inward.normal, inward.tangent)
      expect(dot(hCrossOutward, outward.bitangent)).toBeGreaterThan(0)
      expect(dot(hCrossInward, inward.bitangent)).toBeLessThan(0)
    },
  )
})

describe('slideWave / wanderWave — the material\'s 12 animated function parameters (section 3.2)', () => {
  it('slideWave is a linear sawtooth remapped to [min, max]', () => {
    expect(slideWave(0, 0.015, 0, -1)).toBeCloseTo(0)
    expect(frac(0.015 * (1 / 0.015) * 0.5)).toBeCloseTo(0.5)
    expect(slideWave(1 / 0.015 / 2, 0.015, 0, -1)).toBeCloseTo(-0.5)
  })

  it('wanderWave stays within [min, max]', () => {
    for (let t = 0; t < 10; t += 0.37) {
      const v = wanderWave(t, 1, 3, 6)
      expect(v).toBeGreaterThanOrEqual(3)
      expect(v).toBeLessThanOrEqual(6)
    }
  })

  it('wanderWave is a function of t alone', () => {
    expect(wanderWave(2.5, 0.85, 0, 1)).toBe(wanderWave(2.5, 0.85, 0, 1))
  })
})
