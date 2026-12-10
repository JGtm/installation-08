// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { heldReading, lastIndexAt } from '@/lib/replay/replayLogic'
import type { ReplayPoint } from '@/lib/api/types'
import { labelKeyOf, lastLevelChange, magsForWeapon, scopeLevelChanges, weaponFovScaleAt, weaponHiddenAt, type Zoom3d } from './scopeLogic'
import { testReplayDoc } from '../test/testDoc'

// The scan lastLevelChange replaced (scopeLogic before 2026-11-28), kept here as the reference:
// every frame it listed the candidates of the last 300 frames, sorted them and read the level twice
// for each.
function levelAtRef(points: ReplayPoint[], frame: number, hold: number): number {
  const aim = heldReading(points, frame, (p) => p.h, hold)
  if (aim === null) return 0
  const notch = heldReading(points, frame, (p) => p.s, hold)
  if (notch === null || notch.age > aim.age) return 0
  return notch.value > 0 ? Math.min(2, notch.value) : 0
}

// The changes the shared rule drops (scopeLogic levelChangesOf): a raw change (level at c differs from
// c - 1) whose level is the one the raw change before it already reached, over the whole life.
const REPEATED = new WeakMap<ReplayPoint[], Map<string, Set<number>>>()
function repeatedChanges(points: ReplayPoint[], lifeStart: number, hold: number): Set<number> {
  const byKey = REPEATED.get(points) ?? new Map<string, Set<number>>()
  REPEATED.set(points, byKey)
  const key = `${lifeStart}/${hold}`
  const cached = byKey.get(key)
  if (cached) return cached
  const out = repeatedChangesOf(points, lifeStart, hold)
  byKey.set(key, out)
  return out
}

function repeatedChangesOf(points: ReplayPoint[], lifeStart: number, hold: number): Set<number> {
  const levelAtOrZero = (f: number) => (f < lifeStart ? 0 : levelAtRef(points, f, hold))
  const all = [...new Set([lifeStart, ...points.flatMap((p) => [p.t, p.t + hold + 1])])].sort((a, b) => a - b)
  const out = new Set<number>()
  let reached: number | null = null
  for (const c of all) {
    if (levelAtOrZero(c) === levelAtOrZero(c - 1)) continue
    if (levelAtOrZero(c) === reached) out.add(c)
    reached = levelAtOrZero(c)
  }
  return out
}

function lastLevelChangeScan(points: ReplayPoint[], lifeStart: number, frame: number, hold: number): number | null {
  const repeated = repeatedChanges(points, lifeStart, hold)
  const levelAtOrZero = (f: number) => (f < lifeStart ? 0 : levelAtRef(points, f, hold))
  const candidates: number[] = []
  const bound = Math.max(300, hold + 1)
  const i = lastIndexAt(points, frame)
  for (let k = i; k >= 0; k--) {
    const t = points[k].t
    if (t < frame - bound) break
    candidates.push(t, t + hold + 1)
  }
  candidates.push(lifeStart)
  candidates.sort((a, b) => b - a)
  let previous = Infinity
  for (const c of candidates) {
    if (c > frame || c === previous) continue
    previous = c
    if (levelAtOrZero(c) !== levelAtOrZero(c - 1) && !repeated.has(c)) return c
  }
  return null
}

/** A synthetic life: points at random gaps (some on the same frame, some past the 300-frame window), random aim and scope readings. */
function syntheticLife(seed: number, count: number): ReplayPoint[] {
  let x = seed >>> 0 || 1
  const rnd = () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return (x >>> 0) / 0x100000000
  }
  const points: ReplayPoint[] = []
  let t = Math.floor(rnd() * 20)
  for (let k = 0; k < count; k++) {
    const gap = rnd()
    t += gap < 0.05 ? 0 : gap < 0.1 ? 300 + Math.floor(rnd() * 200) : 1 + Math.floor(rnd() * 30)
    const p: ReplayPoint = { t, x: 0, y: 0 }
    if (rnd() < 0.6) p.h = rnd() * 360
    const s = rnd()
    if (s < 0.5) p.s = s < 0.2 ? 0 : s < 0.35 ? 1 : 2
    points.push(p)
  }
  return points
}

// lastLevelChange: the life's changes measured once and bisected give the scan's answer at every
// frame (whole and fractional), across the search window's edge, a hold past the window, and a
// life starting after its first points.
describe('lastLevelChange', () => {
  it('matches the scan it replaced over synthetic lives', () => {
    let compared = 0
    for (const [seed, hold, startShift] of [[1, 15, 0], [7, 15, 40], [42, 3, 0], [99, 400, 10], [2026, 60, -5]] as const) {
      const points = syntheticLife(seed, 160)
      const lifeStart = points[0].t + startShift
      const last = points[points.length - 1].t
      for (let frame = lifeStart - 5; frame <= last + hold + 400; frame += 1) {
        for (const f of [frame, frame + 0.5]) {
          expect(lastLevelChange(points, lifeStart, f, hold), `seed ${seed} hold ${hold} frame ${f}`).toBe(lastLevelChangeScan(points, lifeStart, f, hold))
          compared++
        }
      }
    }
    expect(compared).toBeGreaterThan(10000)
  })

  it('finds many distinct changes in a synthetic life (the comparison is not over nulls alone)', () => {
    const points = syntheticLife(7, 160)
    const found = new Set<number>()
    for (let f = points[0].t; f < points[points.length - 1].t; f += 3) {
      const c = lastLevelChange(points, points[0].t + 40, f, 15)
      if (c !== null) found.add(c)
    }
    expect(found.size).toBeGreaterThan(10)
  })
})

// The ledger's Go port of the level rule (cmd/infinite-theater-3d/serve_ledger_zooms.go, kind
// "zoom") is pinned to this one by a shared fixture: both sides must list its `changes`.
describe('scopeLevelChanges on the shared ledger fixture', () => {
  it('lists the fixture changes the Go ledger lists', () => {
    const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../cmd/infinite-theater-3d/testdata/zoom_rule.json'), 'utf8')) as {
      frameIntervalMs: number
      lives: { start: number; end: number; points: ReplayPoint[]; changes: { t: number; from: number; to: number }[] }[]
    }
    const doc = testReplayDoc({ frameIntervalMs: fixture.frameIntervalMs })
    for (const life of fixture.lives) {
      expect(scopeLevelChanges(doc, life.points, life.start, life.end)).toEqual(life.changes)
    }
  })
})

// magsForWeapon resolves the held weapon's magnifications: the index's mags (read from the weapon's
// sight), otherwise null. There is no hand table any more.
describe('magsForWeapon', () => {
  it('returns the index mags', () => {
    expect(magsForWeapon('0a1992bc', [5, 10])).toEqual([5, 10])
    expect(magsForWeapon('1a22fee6', [3])).toEqual([3])
  })

  it('has no hand fallback: the Shock Rifle without index mags does not zoom', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(magsForWeapon('1a22fee6', null)).toBeNull()
    warn.mockRestore()
  })

  it('warns once and returns null for a key with no mags', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(magsForWeapon('6b049244', null)).toBeNull()
    expect(magsForWeapon('6b049244', null)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

// labelKeyOf resolves the label key of the model key in the document's weaponLabels: the
// cooked artifacts write the keys `0x%08X` (uppercase, prefixed), the model key is lowercase
// without the prefix — the match must cross the two writings, or the label table is dead.
describe('labelKeyOf', () => {
  const doc = testReplayDoc({
    weaponLabels: {
      '0xDAF193C7': { en: 'Stalker Rifle', fr: 'Fusil traqueur', key: 'hinf_stalker_rifle' },
      '0xDAF193C742C9679F': { en: 'Stalker Rifle', fr: 'Fusil traqueur', key: 'hinf_stalker_rifle' },
      '0x0D20C469': { en: 'Skewer', fr: 'Empaleur', key: 'hinf_skewer' },
    },
  })

  it('finds the label key through the uppercase prefixed key of the artifacts', () => {
    expect(labelKeyOf(doc, 'daf193c7')).toBe('hinf_stalker_rifle')
    expect(labelKeyOf(doc, '0d20c469')).toBe('hinf_skewer')
  })

  it('returns null for a family the document does not name', () => {
    expect(labelKeyOf(doc, '6b049244')).toBeNull()
  })

  it('returns null for a document without a weaponLabels table', () => {
    expect(labelKeyOf(testReplayDoc(), 'daf193c7')).toBeNull()
  })
})

// What the zoom does to the first-person weapon is its sight's (west 0x128 bit 3, 0x160), never a weapon table.
describe('the sight and the first-person weapon', () => {
  const zoom = (amount: number): Zoom3d => ({ level: amount > 0 ? 1 : 0, shownLevel: amount > 0 ? 1 : 0, amount, mag: 1 })
  const timing = { inMs: 100, outMs: 100, levelMs: [0] }

  it('hides the weapon only when the sight says so, past the hide ratio', () => {
    expect(weaponHiddenAt(zoom(1), { ...timing, hideWeapon: true })).toBe(true)
    expect(weaponHiddenAt(zoom(0.4), { ...timing, hideWeapon: true })).toBe(false)
    expect(weaponHiddenAt(zoom(1), timing)).toBe(false)
    expect(weaponHiddenAt(zoom(1), null)).toBe(false)
  })

  it("narrows the weapon's field by the sight's fov scale with the zoom ratio", () => {
    expect(weaponFovScaleAt(zoom(1), { ...timing, fovScale: 0.72 })).toBeCloseTo(0.72)
    expect(weaponFovScaleAt(zoom(0.5), { ...timing, fovScale: 0.72 })).toBeCloseTo(0.86)
    expect(weaponFovScaleAt(zoom(0), { ...timing, fovScale: 0.72 })).toBe(1)
    // 0 is unset (the Shock Rifle, Stalker, Skewer): the weapon keeps its field.
    expect(weaponFovScaleAt(zoom(1), { ...timing, fovScale: 0 })).toBe(1)
    expect(weaponFovScaleAt(zoom(1), null)).toBe(1)
  })
})
