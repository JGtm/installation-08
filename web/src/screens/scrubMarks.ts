// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * scrubMarks — the events on the scrub bar: the selected player's kills, deaths and medals
 * (`playerEvents`) plus the match's ledger kinds the marks filter checked (`eventFinder`),
 * each a mark that seeks to just before it.
 *
 * STACKING: three lanes, so no kind hides another. The player's medals sit in a lane above the
 * track, the player's deaths in a lane below it; the player's kills and every match kind share
 * the track lane (a match kind never hides a player medal or death, and two match kinds closer
 * than the spacing group into one mark, the first event's glyph).
 *
 * SPACING: within a lane, marks closer than `MIN_MARK_SPACING_PX` on screen merge into one
 * group (greedy, measured from the group's first mark, so a group never spans more than that
 * spacing). A group seeks to its first event and its tooltip lists every event in it.
 *
 * Pure: no React, no DOM. Times are on the replay axis (ms from frame 0), like the kill list.
 */
import { formatClock } from '../lib/replay/replayLogic'
import type { ReplayKill } from '../features/match-replay/model/killFeedLogic'
import type { SceneObject } from '../features/match-replay/scene3d/cameraScript3d'
import { clampUnit } from './scrubMath'

/** Seconds a mark seeks BEFORE its event, so the viewer sees it happen. */
export const MARK_LEAD_SECONDS = 2
/** The smallest on-screen gap, in px, between two marks of one lane before they group. */
export const MIN_MARK_SPACING_PX = 8
/** Within this many seconds after a mark's lead point, "previous" skips that mark (so it can
 *  step back past the one just jumped to while the replay plays on). */
export const PREVIOUS_MARK_SLACK_SECONDS = 1

/** `event`: a match's ledger event the marks filter checked (`eventFinder`), on the track like a kill. */
export type MarkKind = 'kill' | 'death' | 'medal' | 'event'

export interface PlayerEvent {
  kind: MarkKind
  /** Replay-axis instant, ms. */
  ms: number
  /** What it is, without the clock: "Kill: X (BR75)", "Death: by Y", "Double Kill". */
  label: string
  /** The ledger's own kind when `kind` is 'event': what the mark's glyph is styled by (`markStyles`). */
  ledgerKind?: string
  /** Where it happened, GAME coordinates (z up), when the ledger places it. */
  pos?: { x: number; y: number; z: number }
  /** The film object the event is about (`eventFinder.objectOf`): the orbit camera turns around it. */
  object?: SceneObject
  /** A medal's art (the game's own badge): the timeline lane shows it. */
  medalUrl?: string
  /** Who did it (a kill's killer), where the bar needs it: free camera splits kills by team. */
  actor?: string
  /** The lane row it draws in, when not its kind's own (`timelineLane.rowKey`): "kill:<team>". */
  row?: string
}

/** The lane a mark draws in: the player's medals above the track, his deaths below it, the rest on it. */
export type MarkLane = 'medal' | 'death' | 'track'

/** laneOf: the player's medals and deaths keep their own lanes; a player's kills and every
 *  match kind (its ledger kind, whatever it is) share the track. */
export function laneOf(e: PlayerEvent): MarkLane {
  if (e.kind === 'medal') return 'medal'
  if (e.kind === 'death') return 'death'
  return 'track'
}

/** eventKind: what a mark's glyph is styled by: the event's own kind for a player event, the
 *  ledger's kind for a match one (`markStyles.markGlyphClass`). */
export function eventKind(e: PlayerEvent): string {
  return e.ledgerKind ?? e.kind
}

/** A medal on the replay axis (`medalsOfFeed`). */
export interface ScrubMedal {
  ms: number
  xuid: string
  name: string
  imageUrl?: string
}

/** The selected player's kills, deaths and medals, in time order; none without a player. */
export function playerEvents(
  xuid: string | null,
  kills: readonly ReplayKill[],
  medals: readonly ScrubMedal[],
  nameOf: (xuid: string, fallback?: string) => string,
): PlayerEvent[] {
  if (!xuid) return []
  const out: PlayerEvent[] = []
  for (const k of kills) {
    if (k.victimXuid === xuid) {
      out.push({ kind: 'death', ms: k.replayMs, label: k.xuid && k.xuid !== xuid ? `Death: by ${nameOf(k.xuid)}` : 'Death' })
    } else if (k.xuid === xuid) {
      const victim = k.victimXuid || k.victimGamertag ? nameOf(k.victimXuid, k.victimGamertag) : ''
      const weapon = k.weaponLabel ? ` (${k.weaponLabel})` : ''
      out.push({ kind: 'kill', ms: k.replayMs, label: victim ? `Kill: ${victim}${weapon}` : `Kill${weapon}` })
    }
  }
  for (const m of medals) {
    if (m.xuid === xuid) out.push({ kind: 'medal', ms: m.ms, label: m.name, ...(m.imageUrl ? { medalUrl: m.imageUrl } : {}) })
  }
  return out.sort((a, b) => a.ms - b.ms)
}

/** A kill feed entry another player got credit for (not a suicide, a fall or the map). */
function credited(k: ReplayKill): boolean {
  return !!k.xuid && k.xuid !== k.victimXuid
}

/** The whole match's kills and medals (free camera, nobody followed), in time order. Free camera
 *  has no deaths row (every death is someone's kill): a kill is one another player got credit
 *  for ("killer > victim"), with its killer as `actor` so the bar can split kills by team; a
 *  suicide or a fall is not drawn. */
export function matchEvents(
  kills: readonly ReplayKill[],
  medals: readonly ScrubMedal[],
  nameOf: (xuid: string, fallback?: string) => string,
): PlayerEvent[] {
  const out: PlayerEvent[] = []
  for (const k of kills) {
    if (!credited(k)) continue
    const victim = k.victimXuid || k.victimGamertag ? nameOf(k.victimXuid, k.victimGamertag) : 'Someone'
    const weapon = k.weaponLabel ? ` (${k.weaponLabel})` : ''
    out.push({ kind: 'kill', ms: k.replayMs, label: `Kill: ${nameOf(k.xuid)} > ${victim}${weapon}`, actor: k.xuid })
  }
  for (const m of medals) {
    out.push({ kind: 'medal', ms: m.ms, label: `${m.name}: ${nameOf(m.xuid)}`, actor: m.xuid, ...(m.imageUrl ? { medalUrl: m.imageUrl } : {}) })
  }
  return out.sort((a, b) => a.ms - b.ms)
}

/** `matchEvents`' counts by kind, for the Marks menu. */
export function matchCounts(kills: readonly ReplayKill[], medals: readonly ScrubMedal[]): { kill: number; medal: number } {
  let kill = 0
  for (const k of kills) if (credited(k)) kill++
  return { kill, medal: medals.length }
}

/** The frame an event's mark seeks to: `MARK_LEAD_SECONDS` before it, inside the document. */
export function leadFrame(ms: number, fps: number, frameCount: number): number {
  const last = Math.max(0, frameCount - 1)
  return Math.min(last, Math.max(0, Math.round((ms / 1000 - MARK_LEAD_SECONDS) * fps)))
}

/** One mark on the bar: one event, or several close ones of one lane. */
export interface ScrubMark {
  key: string
  /** The lane it draws in (`laneOf`). */
  lane: MarkLane
  /** What its glyph is styled by: the first event's kind (`eventKind`). */
  style: string
  /** Bar position of the group's first event, in [0, 1]. */
  fraction: number
  /** The frame a click seeks to (the first event's lead frame). */
  frame: number
  events: PlayerEvent[]
  /** Tooltip: one "label clock" line per event. */
  title: string
}

function titleOf(events: readonly PlayerEvent[]): string {
  return events.map((e) => `${e.label} ${formatClock(e.ms)}`).join('\n')
}

/** Groups each lane's events into marks under the spacing rule (see the header): the track's
 *  events of different kinds group alike, each group keeps its first event's glyph. */
export function groupMarks(
  events: readonly PlayerEvent[],
  timing: { fps: number; frameCount: number },
  widthPx: number,
): ScrubMark[] {
  const last = Math.max(1, timing.frameCount - 1)
  const fractionOf = (ms: number) => clampUnit((ms * timing.fps) / 1000 / last)
  const marks: ScrubMark[] = []
  for (const lane of ['medal', 'death', 'track'] as const) {
    let group: PlayerEvent[] = []
    const flush = () => {
      if (group.length === 0) return
      const first = group[0]
      marks.push({ key: `${lane}-${first.ms}`, lane, style: eventKind(first), fraction: fractionOf(first.ms), frame: leadFrame(first.ms, timing.fps, timing.frameCount), events: group, title: titleOf(group) })
      group = []
    }
    for (const e of events) {
      if (laneOf(e) !== lane) continue
      if (group.length > 0 && (fractionOf(e.ms) - fractionOf(group[0].ms)) * widthPx >= MIN_MARK_SPACING_PX) flush()
      group.push(e)
    }
    flush()
  }
  return marks
}

/** The next event whose lead frame is after `frame`, or null when none is left. */
export function nextEvent(events: readonly PlayerEvent[], frame: number, fps: number, frameCount: number): PlayerEvent | null {
  for (const e of events) if (leadFrame(e.ms, fps, frameCount) > frame) return e
  return null
}

/** The previous event before `frame` (see `PREVIOUS_MARK_SLACK_SECONDS`), or null. */
export function previousEvent(events: readonly PlayerEvent[], frame: number, fps: number, frameCount: number): PlayerEvent | null {
  const before = frame - PREVIOUS_MARK_SLACK_SECONDS * fps
  let found: PlayerEvent | null = null
  for (const e of events) if (leadFrame(e.ms, fps, frameCount) < before) found = e
  return found
}

/** The lead frame of the next event after `frame`, or null when none is left. */
export function nextEventFrame(events: readonly PlayerEvent[], frame: number, fps: number, frameCount: number): number | null {
  const e = nextEvent(events, frame, fps, frameCount)
  return e ? leadFrame(e.ms, fps, frameCount) : null
}

/** The lead frame of the previous event before `frame` (see `PREVIOUS_MARK_SLACK_SECONDS`), or null. */
export function previousEventFrame(events: readonly PlayerEvent[], frame: number, fps: number, frameCount: number): number | null {
  const e = previousEvent(events, frame, fps, frameCount)
  return e ? leadFrame(e.ms, fps, frameCount) : null
}
