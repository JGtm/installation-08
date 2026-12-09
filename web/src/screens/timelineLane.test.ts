// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { expect, it } from 'vitest'
import { deadSpans, laneHeight, laneKinds, laneRows, LANE_MIN_HEIGHT_PX, LANE_MIN_ROW_PX, MAX_DEAD_MS, rulerTicks } from './timelineLane'
import { laneArtSizes } from './ScrubBar'
import type { PlayerEvent } from './scrubMarks'

const ev = (kind: PlayerEvent['kind'], ms: number, ledgerKind?: string): PlayerEvent => ({ kind, ms, label: kind, ...(ledgerKind ? { ledgerKind } : {}) })

it('orders the rows player kinds first, then the match kinds in the marks table order, and keeps empty enabled rows', () => {
  expect(laneKinds(['grenade', 'death', 'kill', 'detonation'], [])).toEqual(['kill', 'death', 'detonation', 'grenade'])
  // A search's matches bring their own kinds.
  expect(laneKinds([], [ev('event', 1, 'pickup'), ev('kill', 2)])).toEqual(['kill', 'pickup'])
})

it("splits a kind into its own rows by an event's row key, in the order enabled (free camera's team kills)", () => {
  const rows = laneKinds(['kill:t1', 'kill:t0', 'medal', 'grenade'], [])
  expect(rows).toEqual(['kill:t1', 'kill:t0', 'medal', 'grenade'])
  const events: PlayerEvent[] = [{ ...ev('kill', 1000), row: 'kill:t0' }, { ...ev('kill', 2000), row: 'kill:t1' }, { ...ev('kill', 3000), row: 'kill:t0' }]
  const lane = laneRows(rows, events, { fps: 30, frameCount: 300 }, Number.POSITIVE_INFINITY)
  expect(lane.map((r) => [r.kind, r.marks.length])).toEqual([['kill:t1', 1], ['kill:t0', 2], ['medal', 0], ['grenade', 0]])
  expect(lane[1].marks[0].style).toBe('kill')
})

it('keeps the lane 84 px until the rows would drop under the minimum row', () => {
  expect(laneHeight(3)).toBe(LANE_MIN_HEIGHT_PX)
  // Four kinds on (kills, deaths, medals, grenades): 28 px rows, not 21.
  expect(laneHeight(4)).toBe(4 * LANE_MIN_ROW_PX)
  expect(LANE_MIN_ROW_PX).toBe(28)
})

it('sizes the art from the row: 22 px medals, 18 px glyphs in a 28 px row', () => {
  expect(laneArtSizes(28)).toEqual({ medal: 26, glyph: 14 })
  expect(laneArtSizes(42)).toEqual({ medal: 34, glyph: 14 })
})

it('puts each event in its kind row', () => {
  const rows = laneRows(['kill', 'death', 'pickup'], [ev('kill', 1_000), ev('death', 2_000), ev('event', 3_000, 'pickup')], { fps: 30, frameCount: 3001 }, 1000)
  expect(rows.map((r) => [r.kind, r.marks.length])).toEqual([['kill', 1], ['death', 1], ['pickup', 1]])
})

it('runs a dead stretch from the death to the next life, capped, and skips a death with no later life', () => {
  expect(deadSpans([10_000, 50_000, 90_000], [70_000, 0, 18_000], 100_000)).toEqual([{ from: 0.1, to: 0.18 }, { from: 0.5, to: 0.7 }])
  expect(deadSpans([10_000], [0, 10_000 + MAX_DEAD_MS + 5_000], 100_000)).toEqual([{ from: 0.1, to: 0.1 + MAX_DEAD_MS / 100_000 }])
})

it('ticks every 10 s, labels the minutes after the first', () => {
  const ticks = rulerTicks(125_000)
  expect(ticks.length).toBe(13)
  expect(ticks.filter((t) => t.label).map((t) => t.label)).toEqual(['1:00', '2:00'])
  expect(ticks[3].size).toBe('half')
})
