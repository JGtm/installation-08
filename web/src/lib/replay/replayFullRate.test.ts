// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * Tests — replayFullRate / replayNormalize: the flight at the film's native rate (schema 127) is
 * re-read ONCE, at the boundary.
 *
 * `normalizeReplayDocument` reads the differential columns of `projectiles[].fullRate` and publishes
 * the decoded form (`ReplayFullRateFlightReady`), `t` in ABSOLUTE fractional frames
 * (ms since the grid's origin / frameIntervalMs): the layers read it as-is,
 * with no re-decoding.
 */
import { describe, expect, it } from 'vitest'

import type { ReplayDocument } from '@/lib/api/types'

import { normalizeReplayDocument } from './replayNormalize'
import { vitalsOf, vitalsOfLife } from './replayFullRate'
import { shieldHudAt, shieldHudTrackOf } from '@/features/match-replay/model/shieldHud'

describe('normalizeReplayDocument — projectiles[].fullRate (schema 127)', () => {
  it('decodes the differential fullRate once, at the boundary', () => {
    const frameIntervalMs = 100
    // Differential columns: the first value of each is absolute, the following ones are gaps.
    // The flight starts at absolute frame 100 (t = 10000 ms since the grid origin, at 100 ms/frame).
    const raw = {
      frameIntervalMs,
      bounds: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
      projectiles: [
        {
          t0: 100,
          p: [[0, 0, 0], [2, 1, 0]],
          z: [1.0, 0.5],
          fullRate: {
            t: [10000, 100, 100],
            x: [0, 100, 100],
            y: [0, 30, 40],
            z: [100, -15, -15],
          },
          detoT: 160,
          detoX: 4,
          detoY: 0,
        },
      ],
    }
    const doc = normalizeReplayDocument(raw as unknown as ReplayDocument)
    const fr = doc.projectiles[0].fullRate
    expect(fr).toBeDefined()
    // t: cumulative ms / frameIntervalMs = absolute fractional frames, starting at 100.
    expect(fr!.t).toEqual([100, 101, 102])
    // x/y/z: cumulative centi-units / 100 = world units.
    expect(fr!.x).toEqual([0, 1, 2])
    expect(fr!.y).toEqual([0, 0.3, 0.7])
    expect(fr!.z).toEqual([1.0, 0.85, 0.7])
  })

  it('leaves fullRate absent on an artifact without it', () => {
    const raw = {
      frameIntervalMs: 100,
      bounds: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
      projectiles: [{ t0: 0, p: [[0, 0, 0], [1, 1, 0]], detoT: 10, detoX: 1, detoY: 0 }],
    }
    const doc = normalizeReplayDocument(raw as unknown as ReplayDocument)
    expect(doc.projectiles[0].fullRate).toBeUndefined()
  })
})

describe('normalizeReplayDocument — groundWeapons[].flight (schema 145)', () => {
  const item = { t0: 90, t1: 200, t1max: 200, x: 2, y: 0.7, z: 0.7, w: '00000002', origin: 'dropped', dropper: 1, end: 'pickup', picker: 1 }
  const decode = (flight: unknown) =>
    normalizeReplayDocument({ frameIntervalMs: 100, bounds: { minX: 0, minY: 0, maxX: 50, maxY: 50 }, groundWeapons: [{ ...item, flight }] } as unknown as ReplayDocument)
      .groundWeapons[0]

  it('decodes fullRate into path with the projectiles reader, once', () => {
    const g = decode({ t0: 100, p: [[0, 0, 0], [2, 2, 0.7]], z: [1, 0.7], fullRate: { t: [10000, 100, 100], x: [0, 100, 100], y: [0, 30, 40], z: [100, -15, -15] } })
    expect(g.path).toEqual({ t: [100, 101, 102], x: [0, 1, 2], y: [0, 0.3, 0.7], z: [1, 0.85, 0.7] })
    expect('flight' in g).toBe(false)
    // The resting place is untouched.
    expect([g.x, g.y, g.z]).toEqual([2, 0.7, 0.7])
  })

  it('falls back to the grid points at absolute frames t0 + dt', () => {
    const g = decode({ t0: 100, p: [[0, 0, 0], [2, 2, 0.7]], z: [1, 0.7] })
    expect(g.path).toEqual({ t: [100, 102], x: [0, 2], y: [0, 0.7], z: [1, 0.7] })
  })

  it('has no path without a flight, or with a grid lacking heights or a second point', () => {
    expect(decode(undefined).path).toBeUndefined()
    expect(decode({ t0: 100, p: [[0, 0, 0], [2, 2, 0.7]] }).path).toBeUndefined()
    expect(decode({ t0: 100, p: [[0, 0, 0]], z: [1] }).path).toBeUndefined()
  })
})

// Schema 148: the full-rate vitality columns carry every i4/i5 record of a life, a seated player's
// included (no position, so no point): the readings land on their frames, the frame's last record wins.
describe('vitalsOf (schema 148)', () => {
  const raw = {
    t: [0], x: [0], y: [0], z: [0],
    // 0 ms, 20 ms (same 33 ms frame), 100 ms (frame 3), 400 ms (frame 12)
    vitT: [0, 20, 80, 300],
    sq: [64, 32, -1, 0],
    rc: [0, 0, -1, 1],
    dl: [0, 300, -1, 120],
    hp: [-1, -1, 500, -1],
  }
  it('reads the columns by frame, the last record of a frame winning', () => {
    const v = vitalsOf(raw, 33, [])
    expect(v.map((r) => r.t)).toEqual([0, 3, 12])
    expect(v[0]).toMatchObject({ sh: 0.5, sq: 32, dl: 300, rc: false })
    expect(v[1]).toEqual({ t: 3, hp: 0.5 })
    expect(v[2]).toMatchObject({ sh: 0, rc: true, dl: 120 })
  })
  it('falls back to the points without columns', () => {
    const pts = [{ t: 1, sh: 0.25 }, { t: 2 }, { t: 3, hp: 0.5 }]
    expect(vitalsOf(undefined, 33, pts)).toEqual([{ t: 1, sh: 0.25 }, { t: 3, hp: 0.5 }])
    expect(vitalsOfLife({ points: pts })).toBe(pts)
  })
  it('a seated hit with no point reaches the HUD bar', () => {
    // Points stop at frame 10 (boarding); the shield drops to zero at frame 12 with no point.
    const points = [{ t: 0 }, { t: 10 }]
    const vit = vitalsOf({ t: [0], x: [0], y: [0], z: [0], vitT: [0, 396], sq: [64, 0], rc: [0, 0], dl: [0, 300], hp: [-1, -1] }, 33, points)
    const bar = shieldHudTrackOf(vit, 33, 0, points)
    expect(shieldHudAt(bar, 13).fraction).toBe(0)
  })
})