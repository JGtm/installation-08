// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * timelineLane — the model of the viewer's thick timeline lane (`TimelineLane`): one row per
 * enabled mark kind, each row's marks grouped under the spacing rule (`scrubMarks.groupMarks`),
 * the followed player's dead stretches (death to his next life), and the ruler's ticks.
 *
 * Pure: no React, no DOM. Times are on the replay axis (ms from frame 0).
 */
import { MARK_KINDS } from './markStyles'
import { eventKind, groupMarks, type PlayerEvent, type ScrubMark } from './scrubMarks'
import { clampUnit } from './scrubMath'

/** The lane's height in px when it holds few rows (the mockup's 84 px). */
export const LANE_MIN_HEIGHT_PX = 84
/** The smallest row: past this many rows the lane grows instead of squeezing them. */
export const LANE_MIN_ROW_PX = 28
/** A dead stretch never runs longer than this (a player who left, or a film that stops saying). */
export const MAX_DEAD_MS = 30_000

/** The player's own kinds lead, in this order; the match's kinds follow in the marks table's order. */
const PLAYER_ORDER = ['kill', 'death', 'medal']

/** A row key's kind: "kill:t0" (one team's kills, free camera) is a kill row. */
export function rowBaseKind(row: string): string {
  const i = row.indexOf(':')
  return i < 0 ? row : row.slice(0, i)
}

/** The row an event draws in: its own `row` when it has one ("kill:t0"), else its kind's. */
export function rowKey(e: PlayerEvent): string {
  return e.row ?? eventKind(e)
}

function kindRank(kind: string): number {
  const base = rowBaseKind(kind)
  const i = PLAYER_ORDER.indexOf(base)
  if (i >= 0) return i
  const j = (MARK_KINDS as readonly string[]).indexOf(base)
  return j >= 0 ? 100 + j : 1000
}

/** The rows the lane draws: every enabled row (even an empty one, so the row stays put), plus
 *  any row the events carry that the list lacks (a search's matches), in menu order; a kind's
 *  split rows ("kill:t0", "kill:t1") keep the order they were enabled in. */
export function laneKinds(enabled: readonly string[], events: readonly PlayerEvent[]): string[] {
  const kinds = new Set(enabled)
  for (const e of events) kinds.add(rowKey(e))
  const order = [...kinds]
  return order.sort((a, b) => kindRank(a) - kindRank(b)
    || (rowBaseKind(a) === rowBaseKind(b) ? order.indexOf(a) - order.indexOf(b) : a.localeCompare(b)))
}

/** The lane's height for `rows` rows: the mockup's 84 px, taller once a row would drop under
 *  `LANE_MIN_ROW_PX`. */
export function laneHeight(rows: number): number {
  return Math.max(LANE_MIN_HEIGHT_PX, rows * LANE_MIN_ROW_PX)
}

export interface LaneRow {
  kind: string
  marks: ScrubMark[]
}

/** Each row's marks: the events of its kind, grouped under the spacing rule. */
export function laneRows(
  kinds: readonly string[],
  events: readonly PlayerEvent[],
  timing: { fps: number; frameCount: number },
  widthPx: number,
): LaneRow[] {
  return kinds.map((kind) => ({
    kind,
    marks: groupMarks(events.filter((e) => rowKey(e) === kind), timing, widthPx).map((m) => ({ ...m, key: `${kind}-${m.key}` })),
  }))
}

/** A stretch of the lane as fractions of the bar. */
export interface LaneSpan {
  from: number
  to: number
}

/** The followed player's dead stretches: from each death to the start of his next life (capped
 *  at `MAX_DEAD_MS`); a death with no later life draws no stretch. `lifeStartsMs` in any order. */
export function deadSpans(deathsMs: readonly number[], lifeStartsMs: readonly number[], durationMs: number): LaneSpan[] {
  if (durationMs <= 0) return []
  const starts = [...lifeStartsMs].sort((a, b) => a - b)
  const out: LaneSpan[] = []
  for (const d of deathsMs) {
    const next = starts.find((s) => s > d)
    if (next === undefined) continue
    const end = Math.min(next, d + MAX_DEAD_MS)
    out.push({ from: clampUnit(d / durationMs), to: clampUnit(end / durationMs) })
  }
  return out
}

/** One ruler tick: a minute (tall, labeled after 0:00), a half minute (medium) or 10 s (short). */
export interface RulerTick {
  fraction: number
  size: 'minute' | 'half' | 'ten'
  /** The minute's label ("2:00"), only on minutes after the first. */
  label?: string
}

export function rulerTicks(durationMs: number): RulerTick[] {
  if (durationMs <= 0) return []
  const out: RulerTick[] = []
  for (let s = 0; s * 1000 <= durationMs; s += 10) {
    const size = s % 60 === 0 ? 'minute' : s % 30 === 0 ? 'half' : 'ten'
    out.push({ fraction: (s * 1000) / durationMs, size, ...(size === 'minute' && s > 0 ? { label: `${s / 60}:00` } : {}) })
  }
  return out
}
