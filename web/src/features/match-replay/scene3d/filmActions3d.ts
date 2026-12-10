// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** Film actions converted onto the grid, and jump endings derived from the vertical trajectory. */
import { framesPerSecond, msToFrames } from '@/lib/replay/replayLogic'
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

import { magazineAtReload } from '../model/reloadMagazine'
import { reloadReadings } from '../model/reloadStarts'

import type { Span } from './clipSelect3d'
import { reloadEpisodes, type ReloadEpisode } from './firstPersonReload3d'
import type { Tracks3d } from './tracks3d'

export function actionsBySlot(doc: ReplayDocumentReady, kind: string): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const a of doc.actions) {
    if (a.kind !== kind) continue
    const list = out.get(a.slot) ?? []
    list.push(msToFrames(a.ms, doc))
    out.set(a.slot, list)
  }
  for (const list of out.values()) list.sort((a, b) => a - b)
  return out
}

/**
 * reloadsBySlot: each life's reload starts and reload cuts on the frame grid
 * (`reloadStarts`: a repeated instant starts no reload, it ends the one under way).
 */
export function reloadsBySlot(doc: ReplayDocumentReady): { starts: Map<number, number[]>; cuts: Map<number, number[]> } {
  const starts = new Map<number, number[]>()
  const cuts = new Map<number, number[]>()
  for (const [slot, r] of reloadReadings(doc)) {
    if (r.starts.length > 0) starts.set(slot, r.starts.map((ms) => msToFrames(ms, doc)))
    if (r.cuts.length > 0) cuts.set(slot, r.cuts.map((ms) => msToFrames(ms, doc)))
  }
  return { starts, cuts }
}

/**
 * reloadEpisodesBySlot: each life's reload episodes (`reloadEpisodes`) on the frame grid,
 * each marked with whether the in-hand magazine was empty at its start (`magazineAtReload`).
 */
export function reloadEpisodesBySlot(doc: ReplayDocumentReady): Map<number, ReloadEpisode[]> {
  const out = new Map<number, ReloadEpisode[]>()
  const fps = framesPerSecond(doc)
  for (const [slot, r] of reloadReadings(doc)) {
    const byFrame = new Map(r.starts.map((ms) => [msToFrames(ms, doc), ms]))
    const isEmpty = (frame: number) => {
      const ms = byFrame.get(frame)
      const remaining = ms === undefined ? null : magazineAtReload(doc, slot, ms, r.starts)
      return remaining === null ? null : remaining === 0
    }
    const episodes = reloadEpisodes([...byFrame.keys()], r.cuts.map((ms) => msToFrames(ms, doc)), fps, isEmpty)
    if (episodes.length > 0) out.set(slot, episodes)
  }
  return out
}

/** A life descends below this vertical speed (u/s): the film decoder's own fall threshold (`seuilChuteUS`). */
const FALL_START_SPEED = -0.6
/**
 * A descent is a fall (walking off a ledge) once it reaches this downward speed (u/s) and drops at
 * least FALL_MIN_DROP (u). Film 2b58d3c0: stairs and bumps at a run stay at or under 1.8 u/s and
 * 0.2 u; its seven walk-off falls drop 0.8 to 2.3 u and reach 3 to 6 u/s.
 */
const FALL_PEAK_SPEED = 2.5
const FALL_MIN_DROP = 0.5
/**
 * The player's gravity, world units per second squared: the Library's fit to 8,487 jump arcs
 * (CONFIRMED by measurement, infinite-library docs/research/g-slide.md section 3: 6.77 u/s², and the
 * same g predicts ledge drops' touchdown speeds within 3%).
 */
export const PLAYER_GRAVITY = 6.77

/**
 * fasterThanFreeFall — whether a descent of `drop` u over `seconds` is faster than a free fall could
 * make it: leaving its start at a vertical speed no faster than FALL_START_SPEED (the sample before
 * it read no faster), a body in free fall needs at least (-v0 + sqrt(v0² + 2 g drop)) / g. A descent
 * that beats that, one frame of slack (`frameS`) given, was pulled down by the ground: a walk down
 * stairs or a slope, never a fall. Film 205e48d5 (Recharge), TasteThePainbow at 136.75 s: 0.81 u in
 * 0.33 s where a fall needs 0.41 s, reaching 3.3 u/s where one could reach 1.8.
 */
export function fasterThanFreeFall(drop: number, seconds: number, frameS: number): boolean {
  const v0 = -FALL_START_SPEED
  const minSeconds = (-v0 + Math.sqrt(v0 * v0 + 2 * PLAYER_GRAVITY * drop)) / PLAYER_GRAVITY
  return seconds + frameS < minSeconds
}

/**
 * fallsOf: slot `slot`'s falls with no jump, as spans from the point the descent leaves to the frame
 * before the first point on the ground (the landing is at t1 + 1, as a jump's), read from its
 * track's heights. A descent that starts inside a jump (`jumps`, t0 to t1 + 1) belongs to that jump,
 * and one faster than a free fall (`fasterThanFreeFall`) is a walk down stairs or a slope. The film
 * carries no ground or airborne flag of its own to read instead.
 */
export function fallsOf(doc: ReplayDocumentReady, slot: number, jumps: readonly Span[]): Span[] {
  const fps = framesPerSecond(doc)
  const out: Span[] = []
  for (const track of doc.tracks) {
    if (track.slot !== slot) continue
    const pts = track.points
    let start = -1
    let peak = 0
    const close = (end: number) => {
      const t0 = pts[start].t
      const drop = (pts[start].z ?? 0) - (pts[end].z ?? 0)
      const ballistic = !fasterThanFreeFall(drop, (pts[end].t - t0) / fps, 1 / fps)
      if (peak >= FALL_PEAK_SPEED && drop >= FALL_MIN_DROP && ballistic && !jumps.some((j) => j.t0 <= t0 && t0 <= j.t1 + 1)) out.push({ t0, t1: pts[end].t - 1 })
      start = -1
      peak = 0
    }
    for (let i = 1; i < pts.length; i++) {
      const dt = (pts[i].t - pts[i - 1].t) / fps
      if (dt <= 0) continue
      const z1 = pts[i].z
      const z0 = pts[i - 1].z
      // A point without a height ends the descent read so far (a fall is never read across it).
      if (z1 === undefined || z0 === undefined) {
        if (start >= 0) close(i - 1)
        continue
      }
      const vz = (z1 - z0) / dt
      if (vz < FALL_START_SPEED) {
        if (start < 0) start = i - 1
        peak = Math.max(peak, -vz)
      } else if (start >= 0) close(i - 1)
    }
    if (start >= 0) close(pts.length - 1)
  }
  return out.sort((a, b) => a.t0 - b.t0)
}

/** Duration of a vertical plateau that counts as a landing when no descent preceded it (peak excluded). */
const PLATEAU_WITHOUT_FALL_S = 0.2
/**
 * How far below a jump's peak (u) its height must be before the jump reads as coming down. MEASURED
 * on film 205e48d5 (Recharge), TasteThePainbow's jump at 131.46 s: the film's heights step by 0.01 u,
 * and the apex read 3.11, 3.09, 3.09, 3.07: a 0.02 u dip, then a still pair, ended the jump at its
 * apex (132.02 s) and its whole way down read as a walk-off fall.
 */
const JUMP_APEX_WOBBLE = 0.05

/** Ends at vertical stabilization after movement, or after 1.5s with no landing observed. */
export function jumpFromAction(doc: ReplayDocumentReady, tracks: Tracks3d, slot: number, start: number): Span {
  const climb = doc.stances.filter((s) => s.slot === slot && s.kind === 'clamber' && s.t0 >= start)
    .reduce((end, s) => Math.min(end, s.t0), Infinity)
  const limit = Math.min(start + msToFrames(1500, doc), climb)
  const track = doc.tracks.find((t) => t.slot === slot && t.xuid && (t.startFrame ?? t.points[0]?.t ?? Infinity) <= start && (t.endFrame ?? t.points.at(-1)?.t ?? -Infinity) >= start)
  const life = track?.xuid ? tracks.life(track.xuid, start) : null
  const ground = tracks.sampleSlot(slot, start)?.z
  if (!life || ground === undefined) return { t0: start, t1: limit - 1 }
  let movement = false
  let falling = false
  let stillCount = 0
  let previous = { t: start, z: ground }
  let plateauStart = start
  let peak = ground
  const fps = framesPerSecond(doc)
  for (const p of life.pts) {
    if (p.t <= start) continue
    if (p.t > limit) break
    if (p.g) return { t0: start, t1: previous.t - 1 }
    const speed = (p.z - previous.z) * fps / (p.t - previous.t)
    peak = Math.max(peak, p.z)
    if (Math.abs(speed) > 0.1) {
      movement = true
      // Descending only once below the peak by more than the apex's own wobble: a dip of a few
      // height steps there is still the top of the arc, not the way down to a landing.
      if (speed < 0 && peak - p.z > JUMP_APEX_WOBBLE) falling = true
      stillCount = 0
    } else if (movement) {
      if (stillCount++ === 0) plateauStart = previous.t
      // The jump's peak is also a plateau: with no descent seen, a held plateau is required.
      const held = falling ? stillCount >= 2 : p.t - plateauStart >= PLATEAU_WITHOUT_FALL_S * fps
      if (held) return { t0: start, t1: plateauStart - 1 }
    }
    previous = p
  }
  return { t0: start, t1: Math.min(limit, track?.endFrame ?? track?.points.at(-1)?.t ?? limit) - 1 }
}
