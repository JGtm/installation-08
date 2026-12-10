// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { testReplayDoc } from '../test/testDoc'
import { fallsOf, fasterThanFreeFall, jumpFromAction, PLAYER_GRAVITY } from './filmActions3d'
import { buildTracks3d } from './tracks3d'

function film(z: number[], atFullRate = true) {
  const t = z.map((_, i) => atFullRate ? i / 6 : i)
  const doc = testReplayDoc({ frameIntervalMs: 100, tracks: [{ slot: 1, team: 0, xuid: 'A',
    startFrame: 0, endFrame: 20, points: [{ t: 0, x: 0, y: 0, z: z[0] }, { t: 20, x: 0, y: 0, z: z.at(-1) }] }] })
  const points = t.map((time, i) => ({ t: time, x: 0, y: 0, z: z[i] }))
  const fullRate = { t, x: t.map(() => 0), y: t.map(() => 0), z, gaps: [], aimT: [], h: [], p: [] }
  return { ...doc, tracks: [{ ...doc.tracks[0], points, ...(atFullRate ? { fullRate } : {}) }] }
}

function end(doc: ReturnType<typeof film>) {
  return jumpFromAction(doc, buildTracks3d(doc), 1, 0).t1 + 1
}

describe('film jump landing', () => {
  it('detects a flat jump at full rate', () => {
    expect(end(film([0, 0.1, 0.2, 0.1, 0, 0, 0]))).toBeCloseTo(4 / 6)
  })
  it('detects a higher landing after a rise', () => {
    expect(end(film([0, 0.1, 0.2, ...Array.from({ length: 16 }, () => 0.3)]))).toBeCloseTo(3 / 6)
  })
  it('does not mistake a ballistic jump\'s peak for a landing', () => {
    // 60 Hz: rise 1.6 u/s, gravity 4 u/s², ground found again around 0.8s.
    const z = Array.from({ length: 80 }, (_, i) => Math.max(0, 1.6 * (i / 60) - 2 * (i / 60) ** 2))
    const doc = film(z)
    const t = z.map((_, i) => i / 6)
    doc.tracks[0].points = t.map((time, i) => ({ t: time, x: 0, y: 0, z: z[i] }))
    doc.tracks[0].fullRate = { ...doc.tracks[0].fullRate!, t, x: t.map(() => 0), y: t.map(() => 0) }
    expect(end(doc)).toBeGreaterThan(7.5)
    expect(end(doc)).toBeLessThan(8.5)
  })
  it('keeps a long fall until the 1.5s ceiling', () => {
    expect(end(film(Array.from({ length: 100 }, (_, i) => -i * 0.1)))).toBe(15)
  })
  it('cuts at the start of a climb on the same slot', () => {
    const doc = film(Array.from({ length: 100 }, (_, i) => -i * 0.1))
    doc.stances = [{ slot: 2, kind: 'clamber', t0: 2, t1: 3 }, { slot: 1, kind: 'clamber', t0: 4, t1: 6 }]
    expect(end(doc)).toBe(4)
  })
  it('recognizes the same landing at 10 Hz', () => {
    expect(end(film([0, 0.2, 0.4, 0.2, 0, 0, 0], false))).toBe(4)
  })
  it('keeps the arc when its apex dips a height step and holds (205e48d5, 131.46 s)', () => {
    // The film's heights at 10 Hz here: up to 3.11, a 0.02 dip and a still pair at the top, then down.
    const z = [2.2, 2.6, 2.9, 3.05, 3.11, 3.09, 3.09, 3.07, 3.0, 2.8, 2.5, 2.2, 2.2, 2.2]
    expect(end(film(z, false))).toBe(11)
  })
  it('stops at the last position before a gap', () => {
    const doc = film([0, 0.1, 0.2, 0.1, 0])
    doc.tracks[0].fullRate!.gaps = [3]
    expect(end(doc)).toBeCloseTo(2 / 6)
  })
})

/** A walking track at 30 Hz (33 ms frames): 2.8 u/s level, then the given heights, then level. */
function walk(descent: number[]) {
  const z = [3.03, 3.03, 3.03, ...descent, ...Array.from({ length: 6 }, () => descent.at(-1)!)]
  const points = z.map((h, i) => ({ t: i, x: i * 2.8 * 0.033, y: 0, z: h }))
  return testReplayDoc({ frameIntervalMs: 33, tracks: [{ slot: 1, team: 0, xuid: 'A', startFrame: 0, endFrame: points.length - 1, points }] })
}

describe('walk-off falls', () => {
  it('a walk down a slope is not a fall (205e48d5, 136.75 s: 0.81 u in 0.33 s, faster than gravity)', () => {
    const doc = walk([3.0, 2.97, 2.92, 2.86, 2.78, 2.69, 2.6, 2.51, 2.4, 2.31, 2.22])
    expect(fallsOf(doc, 1, [])).toEqual([])
  })
  it('a walk-off drop of the same height still is', () => {
    // Free fall from the ledge at the player's gravity: z = 3.03 - g t² / 2 down to 2.22.
    const drop: number[] = []
    for (let i = 1; ; i++) {
      const h = 3.03 - (PLAYER_GRAVITY * (i * 0.033) ** 2) / 2
      if (h <= 2.22) break
      drop.push(Math.round(h * 100) / 100)
    }
    drop.push(2.22)
    const falls = fallsOf(walk(drop), 1, [])
    expect(falls).toHaveLength(1)
    expect(falls[0].t1 + 1).toBe(2 + drop.length)
  })
  it('free fall needs its time: a drop faster than gravity allows is the ground pulling', () => {
    expect(fasterThanFreeFall(0.81, 0.33, 0.033)).toBe(true)
    expect(fasterThanFreeFall(0.81, 0.45, 0.033)).toBe(false)
  })
})
