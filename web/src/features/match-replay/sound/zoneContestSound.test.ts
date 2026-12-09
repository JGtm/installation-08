// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ObjectiveElementReady } from '../layers/objectivesLayer'
import { contestOnsets, inZoneVolume } from './zoneContestSound'

const box: ObjectiveElementReady = {
  role: 'strongholds_zone', team: -1, x: 0, y: 0, z: 0, kind: 'zone', family: 'box',
  halfX: 2, halfY: 1, radius: 0, fwd: { x: 1, y: 0 }, upZ: 2, downZ: 0, typeId: 1818458590,
}
const cyl: ObjectiveElementReady = { ...box, family: 'cylinder', radius: 3, halfX: 0, halfY: 0 }

/** A life standing at x for frames [from, to] (one point per frame), outside (x = 50) otherwise. */
function life(team: number, from: number, to: number, x = 0) {
  const points = []
  for (let t = 0; t <= 100; t++) points.push({ t, x: t >= from && t <= to ? x : 50, y: 0, z: 0 })
  return { team, points }
}

describe('inZoneVolume', () => {
  it('reads the box along and across its axis, and its height', () => {
    expect(inZoneVolume(box, { t: 0, x: 1.9, y: 0.9, z: 0 })).toBe(true)
    expect(inZoneVolume(box, { t: 0, x: 0, y: 1.5, z: 0 })).toBe(false)
    expect(inZoneVolume(box, { t: 0, x: 0, y: 0, z: 5 })).toBe(false)
  })
  it('reads the cylinder by radius', () => {
    expect(inZoneVolume(cyl, { t: 0, x: 2, y: 2, z: 0 })).toBe(true)
    expect(inZoneVolume(cyl, { t: 0, x: 3, y: 3, z: 0 })).toBe(false)
  })
})

describe('contestOnsets', () => {
  const heldByAlly = { spans: [{ t0: 0, t1: 100, owner: 0 }] }
  const neutral = { spans: [{ t0: 0, t1: 100, owner: null }] }

  it('sounds when an enemy enters a zone the ally team holds, nobody of ours inside', () => {
    expect(contestOnsets(box, heldByAlly, [life(1, 20, 40)], 0, 10)).toEqual([20])
  })
  it('sounds when an enemy joins an ally inside a neutral zone, not for the ally alone', () => {
    expect(contestOnsets(box, neutral, [life(0, 10, 60), life(1, 30, 40)], 0, 10)).toEqual([30])
    expect(contestOnsets(box, neutral, [life(0, 10, 60)], 0, 10)).toEqual([])
  })
  it('stays silent for an enemy alone in a zone that is not ours', () => {
    expect(contestOnsets(box, neutral, [life(1, 20, 40)], 0, 10)).toEqual([])
  })
  it('is one contest when it resumes within the re-arm window', () => {
    const flicker = { team: 1, points: [...life(1, 20, 30).points.filter((p) => p.t <= 32), ...life(1, 35, 50).points.filter((p) => p.t > 32)] }
    expect(contestOnsets(box, heldByAlly, [flicker], 0, 10)).toEqual([20])
  })
  it('needs both teams inside when the ally side is unknown', () => {
    expect(contestOnsets(box, heldByAlly, [life(1, 20, 40)], null, 10)).toEqual([])
    expect(contestOnsets(box, heldByAlly, [life(1, 20, 40), life(0, 30, 40)], null, 10)).toEqual([30])
  })
  it('counts a hill only while it is active', () => {
    const hill = { spans: [{ t0: 0, t1: 49, owner: 0, active: false }, { t0: 50, t1: 100, owner: 0, active: true }] }
    expect(contestOnsets(box, hill, [life(1, 20, 70)], 0, 10)).toEqual([50])
  })
})
