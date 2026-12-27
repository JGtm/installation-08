// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * chainArcs3d.ts — THE BOLTS A SHOT SENDS ON FROM WHAT IT HIT (the Shock Rifle's arcs, the
 * Disruptor's), found in the film. Pure: no scene, no clock but the document's.
 *
 * THE TAGS (`ShotTable.chains`, Go chain_arcs.go): a projectile's submunition events spawn a bolt on a
 * target near what it hit, and the bolt draws its chain effect from the object it leaves to the one it
 * sticks to. A bolt deals its own damage (`jpt!`), so the table is keyed by it, and names the
 * projectiles that spawn the bolt with the damages those deal (`from`).
 *
 * THE FILM: every damage names its `jpt!` (`damages[].src`), its victim and its author. A damage of a
 * chain's own `jpt!` is one bolt landing on that player at that frame: the END of an arc, certain.
 *
 * THE START is what the bolt left. In order:
 *  1. another player the same author damaged with one of the bolt's parents, the latest one, within
 *     the bolt's range at that hit (`playerStart`);
 *  2. else the place the author's own shot of a parent projectile landed on the scenery, within that
 *     range of the victim (a metal prop, a grenade pad: the film gives the damage of a few objects
 *     and the place of none, so the shot's end stands for the object). INFERRED: the game starts the
 *     arc at the object's origin.
 *  3. else nothing: the arc is not drawn (a hit vehicle, a shot the film does not publish).
 *
 * Over 151 stored films (2026-12-27), 83 of the Shock Rifle's 154 bolts on players have a player to
 * start from, and 25 of the Disruptor's 131.
 *
 * FILLS, not read: PARENT_SECONDS, the longest delay the tags give between a hit and its bolt (0.25 s,
 * the Shock Rifle's bolt chaining itself) plus two frames; the range is measured between the
 * players' origins, where the game measures to the target's body, so a body's radius is added on each side.
 */
import type { ChainArc } from './gameShotEffects3d'

/** The longest a bolt lands after the hit it leaves (header). */
export const PARENT_SECONDS = 0.25
const PARENT_SLACK_FRAMES = 2

/** A point in the action root's space. */
export interface ArcPoint {
  x: number
  y: number
  z: number
}

/** What the film gives of a damage. */
export interface ArcDamage {
  t: number
  slot: number
  by?: number | null
  src?: number | null
}

/** One bolt that landed on a player: the arc's end, and the player it left when there is one. */
export interface FilmArc {
  /** The damage's frame. */
  t: number
  victim: number
  by: number
  chain: ChainArc
  /** The player the bolt left; null: none, the author's shot is asked (`shotStart`). */
  from: number | null
  seed: number
}

/** damageKey: a film damage source as the table's keys write it. */
export function damageKey(src: number): string {
  return (src >>> 0).toString(16).padStart(8, '0')
}

function distance(a: ArcPoint, b: ArcPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

/** reachOf: how far apart a bolt's two ends may stand (header, FILLS). */
export function reachOf(chain: ChainArc, bodyRadius: number): number {
  return chain.range + 2 * bodyRadius
}

/** parentFrames: how many frames before its damage a bolt's parent may be. */
export function parentFrames(framesPerSecond: number): number {
  return Math.ceil(PARENT_SECONDS * framesPerSecond) + PARENT_SLACK_FRAMES
}

/**
 * filmArcs lists the bolts of `chains` that landed on players, sorted by frame. `at`: a slot's
 * position at a frame (the action root's space), null when he is not alive.
 */
export function filmArcs(
  damages: readonly ArcDamage[],
  chains: Readonly<Record<string, ChainArc>>,
  at: (slot: number, frame: number) => ArcPoint | null,
  framesPerSecond: number,
  bodyRadius: number,
): FilmArc[] {
  const window = parentFrames(framesPerSecond)
  const byAuthor = new Map<number, ArcDamage[]>()
  const ends: { d: ArcDamage; chain: ChainArc }[] = []
  for (const d of damages) {
    if (d.by == null || d.src == null) continue
    const list = byAuthor.get(d.by)
    if (list) list.push(d)
    else byAuthor.set(d.by, [d])
    const chain = chains[damageKey(d.src)]
    if (chain) ends.push({ d, chain })
  }
  return ends
    .map(({ d, chain }, i) => ({
      t: d.t,
      victim: d.slot,
      by: d.by!,
      chain,
      from: playerStart(d, chain, byAuthor.get(d.by!) ?? [], at, window, reachOf(chain, bodyRadius)),
      seed: d.t * 31 + d.slot * 7 + i,
    }))
    .sort((p, q) => p.t - q.t)
}

/** playerStart: the player a bolt left (header, 1), null when no parent hit is near enough. */
function playerStart(d: ArcDamage, chain: ChainArc, hits: readonly ArcDamage[], at: (slot: number, frame: number) => ArcPoint | null, window: number, reach: number): number | null {
  const parents = new Set(chain.from.flatMap((p) => p.damages))
  let best: { slot: number; t: number; r: number } | null = null
  let end: ArcPoint | null | undefined
  for (const h of hits) {
    // The film's clock is one frame coarse: a parent and its bolt may be written a frame apart either way.
    if (h.slot === d.slot || h.slot === d.by || h.t > d.t + 1 || h.t < d.t - window || !parents.has(damageKey(h.src!))) continue
    end ??= at(d.slot, d.t)
    if (!end) return null
    const p = at(h.slot, h.t)
    if (!p) continue
    const r = distance(p, end)
    if (r > reach) continue
    if (!best || h.t > best.t || (h.t === best.t && r < best.r)) best = { slot: h.slot, t: h.t, r }
  }
  return best?.slot ?? null
}


/**
 * shotStart: where the author's shot landed when it stands within the bolt's reach of the victim
 * (header, 2). `shots`: every shot, sorted by time; `fires`: does the shot fire a projectile of this
 * list; `endOf`: where it lands on the scenery, null when it lands on none.
 */
export function shotStart<E extends { slot: number; time: number }>(
  arc: FilmArc,
  shots: readonly E[],
  fires: (e: E, projectiles: readonly string[]) => boolean,
  endOf: (e: E) => ArcPoint | null,
  victimAt: ArcPoint,
  framesPerSecond: number,
  bodyRadius: number,
): ArcPoint | null {
  const window = parentFrames(framesPerSecond)
  const projectiles = arc.chain.from.map((p) => p.projectile)
  const reach = reachOf(arc.chain, bodyRadius)
  let i = lastBefore(shots, arc.t + 2)
  for (; i >= 0 && shots[i].time >= arc.t - window; i--) {
    const s = shots[i]
    if (s.slot !== arc.by || !fires(s, projectiles)) continue
    const end = endOf(s)
    if (end && distance(end, victimAt) <= reach) return end
  }
  return null
}

/** lastBefore: the index of the last shot before `time`, -1 without one. */
function lastBefore(shots: readonly { time: number }[], time: number): number {
  let lo = 0
  let hi = shots.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (shots[mid].time < time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
