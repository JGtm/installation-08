// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import {
  SHIELD_BAR_H,
  SHIELD_BAR_W,
  SHIELD_CENTER,
  SHIELD_QUAD_BEND,
  SHIELD_QUAD_W,
  shieldBarPath,
  shieldBendAt,
  shieldBendMapUrl,
  shieldQuadInnerPath,
  shieldQuadInnerPoints,
  shieldGlossPath,
  shieldStreakPaths,
  traceShieldBar,
  traceShieldGloss,
  traceShieldStreak,
  type ShieldBarPath,
} from './shieldBarGeometry'

describe('shieldBarGeometry', () => {
  it('exports the 1000x74 unit box with the fill centered at x 500', () => {
    expect(SHIELD_BAR_W).toBe(1000)
    expect(SHIELD_BAR_H).toBe(74)
    expect(SHIELD_CENTER).toBe(500)
  })

  it('traces the bar outline into a path: start, two quadratic edges, chamfered ends', () => {
    const calls: [string, ...number[]][] = []
    const path = {
      moveTo: (...a: number[]) => calls.push(['moveTo', ...a]),
      quadraticCurveTo: (...a: number[]) => calls.push(['quadraticCurveTo', ...a]),
      lineTo: (...a: number[]) => calls.push(['lineTo', ...a]),
      closePath: () => calls.push(['closePath']),
    }
    traceShieldBar(path)
    expect(calls).toEqual([
      ['moveTo', 20, 6],
      ['quadraticCurveTo', 500, 34, 980, 6],
      ['lineTo', 1000, 40],
      ['lineTo', 988, 56],
      ['quadraticCurveTo', 500, 86, 12, 56],
      ['lineTo', 0, 40],
      ['closePath'],
    ])
  })

  it('traces the gloss line under the top edge', () => {
    const calls: [string, ...number[]][] = []
    const path: ShieldBarPath = {
      moveTo: (x: number, y: number) => calls.push(['moveTo', x, y]),
      quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => calls.push(['quadraticCurveTo', cpx, cpy, x, y]),
      lineTo: (x: number, y: number) => calls.push(['lineTo', x, y]),
      closePath: () => calls.push(['closePath']),
    }
    traceShieldGloss(path)
    expect(calls).toEqual([
      ['moveTo', 24, 11],
      ['quadraticCurveTo', 500, 39, 976, 11],
    ])
  })

  it('traces the two streaks at their own heights', () => {
    const calls: [string, ...number[]][] = []
    const path: ShieldBarPath = {
      moveTo: (x: number, y: number) => calls.push(['moveTo', x, y]),
      quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => calls.push(['quadraticCurveTo', cpx, cpy, x, y]),
      lineTo: (x: number, y: number) => calls.push(['lineTo', x, y]),
      closePath: () => calls.push(['closePath']),
    }
    traceShieldStreak(path, 0)
    traceShieldStreak(path, 1)
    expect(calls).toEqual([
      ['moveTo', 0, 30],
      ['quadraticCurveTo', 500, 58, 1000, 30],
      ['moveTo', 0, 44],
      ['quadraticCurveTo', 500, 72, 1000, 44],
    ])
  })

  it('outlines the quad inner bar symmetric about x 470, tip to tip, inside the 940x80 quad', () => {
    const pts = shieldQuadInnerPoints()
    expect(pts[0]).toEqual([13, 45])
    expect(pts).toContainEqual([927, 45])
    for (const [x, y] of pts) {
      expect(pts).toContainEqual([SHIELD_QUAD_W - x, y])
      expect(y).toBeGreaterThan(10)
      expect(y).toBeLessThan(70)
    }
    // No duplicated center points: the top and bottom each pass x 470 once.
    expect(pts.filter(([x]) => x === 470)).toEqual([[470, 22], [470, 63]])
    expect(shieldQuadInnerPath()).toMatch(/^M13 45 L.* Z$/)
  })

  it('bends the bar: the center in place, the tips lifted SHIELD_QUAD_BEND, flat beyond them', () => {
    expect(shieldBendAt(470)).toBe(0)
    expect(shieldBendAt(13)).toBe(SHIELD_QUAD_BEND)
    expect(shieldBendAt(927)).toBe(SHIELD_QUAD_BEND)
    expect(shieldBendAt(-50)).toBe(SHIELD_QUAD_BEND)
    expect(shieldBendAt(470 + 457 / 2)).toBeCloseTo(SHIELD_QUAD_BEND / 4)
    const url = shieldBendMapUrl(-96, 1132, 4 * SHIELD_QUAD_BEND)
    expect(url.startsWith('data:image/svg+xml,')).toBe(true)
    // The green runs 0.5 (no lift) at the center to 0.75 (the full lift) at the tips.
    const greens = [...decodeURIComponent(url).matchAll(/rgb\(128,(\d+),128\)/g)].map((m) => +m[1])
    expect(Math.min(...greens)).toBeGreaterThanOrEqual(127)
    expect(Math.max(...greens)).toBe(191)
  })

  it('emits the SVG path strings the live bar uses', () => {
    expect(shieldBarPath()).toBe('M20 6 Q500 34 980 6 L1000 40 L988 56 Q500 86 12 56 L0 40 Z')
    expect(shieldGlossPath()).toBe('M24 11 Q500 39 976 11')
    expect(shieldStreakPaths()).toEqual(['M0 30 Q500 58 1000 30', 'M0 44 Q500 72 1000 44'])
  })
})
