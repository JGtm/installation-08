// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * zoneContestSound.ts — the zone's CONTESTED sound, from who stands inside the zone.
 *
 * THE RULE IS JORDAN'S, FROM HIS PLAY (2026-12-06, CONFIRMED): the game plays its contested sound
 * when an enemy enters a zone the followed player's team is in, or holds. So the trigger is
 * PRESENCE: at least one enemy inside the zone's volume while an ally is inside it too, or while
 * the zone is the ally team's. The sound has no side (`play_004_mod_mp_strongholds_contested`,
 * event `c3327c0b` of bank `1c609526`, has no `_team` / `_enemy` twin).
 *
 * WHAT IS READ. The zone's volume is the map file's (`doc.mapObjectives`, joined to `zoneStates`
 * by the served order exactly as the viewer joins it, `prepareObjectives`), the players are the
 * film's sampled positions (`doc.tracks[].points`, one life per track, with its team), and the
 * owner is the zone state's span. A King of the Hill zone only counts while its hill is active.
 *
 * ONE SOUND PER CONTEST, not per foot in the door: a contest that ends and starts again within
 * `CONTEST_REARM_MS` is the same contest (players crossing the wall's edge flicker in and out).
 *
 * INFERRED: the vertical test takes the track's `z` against the volume's `downZ`/`upZ` with
 * `FEET_SLACK` below the floor; whether `z` is the feet or the body's origin is not settled.
 */
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import { frameToMs, msToFrames } from '../../../lib/replay/replayLogic'
import { normalizeMapObjectives, type ObjectiveElementReady } from '../layers/objectivesLayer'
import { zoneCatalogMatches, zoneElementsOf } from '../layers/zoneStatesLayer'
import { covers } from '../model/replaySpans'
import { soundEvent, type ReplaySoundEvent } from './replaySoundVariants'

/** A contest that ends and resumes within this window is one contest, one sound. */
export const CONTEST_REARM_MS = 3000

/** World units the feet may sit below the volume's floor and still count as inside. */
const FEET_SLACK = 0.5

/** The zone's stem (no side in the game). */
export const ZONE_CONTESTED_STEM = 'objective_zone_contested'

interface SpanLike {
  t0: number
  t1: number
  owner?: number | null
  active?: boolean
}

interface ZoneStateLike {
  zoneRef?: number
  spans: readonly SpanLike[]
}

interface PointLike {
  t: number
  x: number
  y: number
  z?: number | null
}

interface TrackLike {
  team?: number | null
  points: readonly PointLike[]
}

/** inZoneVolume: the point is inside the zone's box or cylinder, and between its floor and ceiling. */
export function inZoneVolume(e: ObjectiveElementReady, p: PointLike): boolean {
  if (p.z != null && Number.isFinite(p.z) && (e.upZ > 0 || e.downZ > 0)) {
    if (p.z < e.z - e.downZ - FEET_SLACK || p.z > e.z + e.upZ) return false
  }
  const dx = p.x - e.x
  const dy = p.y - e.y
  if (e.family === 'cylinder') return dx * dx + dy * dy <= e.radius * e.radius
  const along = dx * e.fwd.x + dy * e.fwd.y
  const across = -dx * e.fwd.y + dy * e.fwd.x
  return Math.abs(along) <= e.halfX && Math.abs(across) <= e.halfY
}

/**
 * presenceRuns: per team, the frame runs [t0, t1] a life spends inside the zone, from its sampled
 * points (a run ends at its last inside point).
 */
function presenceRuns(e: ObjectiveElementReady, tracks: readonly TrackLike[]): Map<number, { t0: number; t1: number }[]> {
  const out = new Map<number, { t0: number; t1: number }[]>()
  for (const tr of tracks) {
    const team = tr.team
    if (team == null || team < 0) continue
    let run: { t0: number; t1: number } | null = null
    for (const p of tr.points) {
      if (inZoneVolume(e, p)) {
        if (run) run.t1 = p.t
        else run = { t0: p.t, t1: p.t }
        continue
      }
      if (run) {
        const list = out.get(team) ?? []
        list.push(run)
        out.set(team, list)
        run = null
      }
    }
    if (run) {
      const list = out.get(team) ?? []
      list.push(run)
      out.set(team, list)
    }
  }
  return out
}

/** contestOnsets: the frames a contest starts in one zone, re-armed after `rearmFrames` of calm. */
export function contestOnsets(
  e: ObjectiveElementReady,
  state: ZoneStateLike,
  tracks: readonly TrackLike[],
  allyTeam: number | null,
  rearmFrames: number,
): number[] {
  const runs = presenceRuns(e, tracks)
  if (runs.size < 1) return []
  const hill = state.spans.some((s) => s.active)
  // The grid where the condition can change: every run's bounds and every span's start.
  const grid = new Set<number>()
  for (const list of runs.values()) for (const r of list) { grid.add(r.t0); grid.add(r.t1 + 1) }
  for (const s of state.spans) grid.add(s.t0)
  const times = [...grid].sort((a, b) => a - b)
  const inside = (team: number, t: number) => (runs.get(team) ?? []).some((r) => t >= r.t0 && t <= r.t1)
  const contested = (t: number): boolean => {
    const span = state.spans.find((s) => covers(s, t))
    if (hill && !span?.active) return false
    const teams = [...runs.keys()].filter((team) => inside(team, t))
    if (allyTeam === null) return teams.length >= 2
    const enemyIn = teams.some((team) => team !== allyTeam)
    const allyIn = teams.includes(allyTeam)
    return enemyIn && (allyIn || span?.owner === allyTeam)
  }
  const out: number[] = []
  let on = false
  let lastEnd = -Infinity
  for (const t of times) {
    const now = contested(t)
    if (now && !on && t - lastEnd >= rearmFrames) out.push(t)
    if (!now && on) lastEnd = t
    on = now
  }
  return out
}

/**
 * zoneContestSoundEvents — the contested sound of every zone, or `null` when the zones cannot be
 * placed (no served geometry, or a catalog the states do not join): the caller then keeps the
 * gauge's own contested rule.
 */
export function zoneContestSoundEvents(doc: ReplayDocumentReady, allyTeam: number | null): ReplaySoundEvent[] | null {
  const states: readonly ZoneStateLike[] = doc.zoneStates ?? []
  if (states.length === 0) return null
  const elements = zoneElementsOf(normalizeMapObjectives(doc.mapObjectives))
  if (elements.length === 0 || !zoneCatalogMatches(doc.coverage?.zones?.catalog, elements.length)) return null
  const tracks: readonly TrackLike[] = doc.tracks ?? []
  const rearm = msToFrames(CONTEST_REARM_MS, doc)
  const out: ReplaySoundEvent[] = []
  for (const st of states) {
    const e = st.zoneRef != null ? elements[st.zoneRef] : undefined
    if (!e) continue
    for (const t of contestOnsets(e, st, tracks, allyTeam, rearm)) out.push(soundEvent(frameToMs(t, doc), ZONE_CONTESTED_STEM))
  }
  return out
}
