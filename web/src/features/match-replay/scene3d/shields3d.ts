// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shields3d.ts — A PLAYER'S SHIELD, read from their track for the body's effects.
 *
 * The document publishes, per track point, the shield fraction (`Point.sh`, 0..1, capped at 1:
 * an overshield isn't distinguishable there). The film only replicates it ON CHANGE: a drop is a
 * hit taken, a drop to zero a break, a run of frame-by-frame rises a recharge (measured on
 * 512155b9: 962 drops including 235 breaks, rises of 0.047 per frame).
 *
 * The effects are a FUNCTION OF THE FRAME: the hit's glow decays with time elapsed since the last
 * drop published before the frame, the break with time since the last drop to zero, recharge
 * holds as long as two neighboring measurements around the frame rise. Nothing accumulates:
 * stepping forward, back, or jumping gives the same value at the same frame.
 */
import { lastIndexAt } from '@/lib/replay/replayLogic'

/** A life's shield measurements, sorted by frame (only the points that carry one). */
export interface ShieldSamples {
  t: number[]
  v: number[]
  /**
   * Per measurement: the frame of the life's next record of any kind (a point with or without a
   * shield), Infinity after the life's last record. A recharge finishes on its own only across a
   * film gap (`riseAcrossFilmGap`).
   */
  after: number[]
}

/** A recharge that runs through a film gap: it goes on at `rate` (per frame) from its last measurement until `cap`. */
export interface RiseAcrossFilmGap {
  rate: number
  cap: number
}

/**
 * riseAcrossFilmGap: a recharge still climbing at measurement `k` when the track has no record of the
 * player (no point within RECHARGE_GAP_FRAMES). The game's recharge runs to full unless a hit stops
 * it, and a hit is a change the film replicates. A FALLBACK, not the eb7f2f94 fix: that 4.9 s hole
 * (slot 512, 0.89 at frame 740) is Jordan standing still, the game sending no position, and the film
 * carries the recharge's q 58 to q 64 in records without position (Library film-format research,
 * CONFIRMED); since grammar-2026-12-05.3 the decoder reads them into the track (held points). Kept
 * until a look on the rebuilt track shows that every such record is read (the bit scan behind the
 * frame walk still keeps only aims); with the data in, nothing here fires, a finished recharge ends at 1.
 * Not a carry-on for any short recharge: a record WITHOUT a measurement right after the last step
 * says the shield held. Since schema 147 the track keeps a frame's last i5 record, so a recharge the
 * film keeps recording ends on its own q 64 sample, and a climb the game interrupts (recharging flag
 * cleared below q 64) stays where it stopped. A later measurement at or below this one says the rise
 * did stop; a higher one caps it. The body (`shieldFxAt`) and the HUD bar (`shieldHudTrackOf`) both
 * read this one rule, so they agree frame for frame.
 */
export function riseAcrossFilmGap(s: ShieldSamples, k: number): RiseAcrossFilmGap | null {
  const { t, v } = s
  if (k < 1 || k >= v.length || !rising(t, v, k - 1, k) || rising(t, v, k, k + 1) || v[k] >= 1 - EPS) return null
  if (s.after[k] - t[k] <= RECHARGE_GAP_FRAMES) return null
  const next = k + 1 < v.length ? v[k + 1] : null
  if (next !== null && next <= v[k] + EPS) return null
  return { rate: (v[k] - v[k - 1]) / (t[k] - t[k - 1]), cap: Math.min(next ?? 1, 1) }
}

/** What the body shows of the shield at a frame. */
export interface ShieldFx {
  /** The glow of a hit taken (0..1), stronger for a bigger drop, decaying. */
  hit: number
  /** The break (0..1): 1 at the instant the shield hits zero, then decaying. */
  broke: number
  /**
   * Time (s) since the break, -1 with no break within `EVENT_SECONDS`: the flash grows with it, and
   * the game's break event plays on it (`bodyShell3d`, the shield's events).
   */
  breakAge: number
  /** The recharge (0 or 1): the shield is rising around the frame. */
  recharge: number
  /** Time (s) since the start of the current rise, -1 outside a recharge. */
  rechargeAge: number
  /**
   * The shield (0..1) at the frame: the last measurement at or before it, 1 before the life's first
   * (the film replicates it on change only: a life that has not changed it is full). The health pass
   * reads it as shield_effects_vitality (`bodyShell3d`, `healthScales`).
   */
  value: number
}

/** Duration of a hit's glow (s): sustained fire keeps it lit, it fades after the last one. */
export const HIT_SECONDS = 0.4
/** Duration of a break's flash (s): a brief spark. */
export const BREAK_SECONDS = 0.25
/** How long after a break its age is still reported (s): the longest shield event plays 3 s. */
export const EVENT_SECONDS = 4
// Below this, a difference between measurements isn't a change (publishing rounds).
const EPS = 0.005
// Two rising measurements more than this many frames apart aren't a recharge: the film replicates
// the recharge every frame (measured), a longer gap is a replication gap.
const RECHARGE_GAP_FRAMES = 2
// A drop's glow: a floor, plus a share of the drop (0.25 = a BR shot gives ~0.9).
const HIT_FLOOR = 0.4
const HIT_PER_DROP = 2

export const NO_SHIELD_FX: Readonly<ShieldFx> = Object.freeze({ hit: 0, broke: 0, breakAge: -1, recharge: 0, rechargeAge: -1, value: 1 })

/** lastAtOrBefore: the index of the last measurement at frame `f` or before, -1 if there is none. */
function lastAtOrBefore(t: readonly number[], f: number): number {
  let lo = 0
  let hi = t.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (t[mid] <= f) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

/**
 * shieldFxAt: what the body shows of the shield at frame `f` (fractional), `fps` frames per
 * second. `out` receives the result (no per-frame allocation) and is returned.
 */
export function shieldFxAt(s: ShieldSamples, f: number, fps: number, out: ShieldFx): ShieldFx {
  Object.assign(out, NO_SHIELD_FX)
  const { t, v } = s
  const k = lastAtOrBefore(t, f)
  if (k < 0) return out
  out.value = Math.min(1, Math.max(0, v[k]))
  // A recharge the film stops replicating through a silence carries on at its own rate until full
  // or the next measurement (`riseAcrossFilmGap`). Held at 0.89 on eb7f2f94, the health pass drew its
  // hexes on the first-person arms for the rest of the life.
  const stop = riseAcrossFilmGap(s, k)
  const continuing = stop !== null
  if (stop && f > t[k]) out.value = Math.min(stop.cap, v[k] + stop.rate * (f - t[k]))
  const window = Math.max(HIT_SECONDS, BREAK_SECONDS, EVENT_SECONDS) * fps
  // Before a life's first measurement the shield is full (a Spartan spawns full and the film
  // replicates only changes, as the HUD's bar reads it, `shieldHudTrackOf`): a first measurement
  // below full is a drop from 1, and a first one at 0 is the break.
  for (let j = k; j >= 0 && f - t[j] < window; j--) {
    const before = j >= 1 ? v[j - 1] : 1
    if (v[j] >= before - EPS) continue
    const age = (f - t[j]) / fps
    if (age < HIT_SECONDS) {
      const u = 1 - age / HIT_SECONDS
      out.hit = u * u * Math.min(1, HIT_FLOOR + HIT_PER_DROP * (before - v[j]))
    }
    if (v[j] <= EPS && before > EPS) {
      out.breakAge = age
      if (age < BREAK_SECONDS) out.broke = 1 - age / BREAK_SECONDS
    }
    break
  }
  out.recharge = rising(t, v, k, k + 1) || (f - t[k] <= RECHARGE_GAP_FRAMES && rising(t, v, k - 1, k)) || (continuing && out.value < 1) ? 1 : 0
  if (out.recharge > 0) {
    // The rise's start: the first measurement of the rising run that leads to the frame.
    let start = k
    while (rising(t, v, start - 1, start)) start--
    out.rechargeAge = Math.max(0, (f - t[start]) / fps)
  }
  return out
}

/** rising: measurement `b` closely follows `a` and rises. */
function rising(t: readonly number[], v: readonly number[], a: number, b: number): boolean {
  return a >= 0 && b < t.length && t[b] - t[a] <= RECHARGE_GAP_FRAMES && v[b] > v[a] + EPS
}

/** A run of frames a life's shield stays at zero: from the drop to zero to the recharge's first rise, or the life's end. */
export interface DepletedRun {
  slot: number
  /** The life's player (bots have none: their team is not known). */
  xuid?: string
  t0: number
  t1: number
}

/**
 * depletedRuns: the frames life `points` (of slot `slot`) spends with its shield at zero, the
 * biped's shield_depleted state that holds the broken shield's arcs (effe 5f5e948b, turned off
 * by body_vitality: the life's last point ends a run). A run starts at the first measurement at
 * zero and ends at the next one above it (the recharge's first rise; INFERRED: the export drops as
 * soon as the shield is no longer empty).
 */
export function depletedRuns(
  slot: number,
  points: readonly { t: number; sh?: number }[],
  xuid?: string,
  endFrame = points[points.length - 1]?.t ?? 0,
): DepletedRun[] {
  const out: DepletedRun[] = []
  let start = -1
  for (const p of points) {
    if (p.sh === undefined) continue
    if (p.sh <= EPS) {
      if (start < 0) start = p.t
    } else if (start >= 0) {
      out.push({ slot, ...(xuid ? { xuid } : {}), t0: start, t1: p.t })
      start = -1
    }
  }
  if (start >= 0 && points.length > 0) out.push({ slot, ...(xuid ? { xuid } : {}), t0: start, t1: Math.max(endFrame, start) })
  return out
}

/** A shield break: the frame a life's shield reached zero from above it (`shieldBreaks`). */
export interface ShieldBreak {
  slot: number
  /** The life's player (bots have none: their team is not known). */
  xuid?: string
  t: number
}

/**
 * shieldBreaks: the frames life `points` (of slot `slot`) breaks its shield, each first measurement
 * at zero after one above it: the "shield" damage section's instant response at threshold 0, which
 * plays the break effect (effe 85659616; infinite-library shield-break.md §1.3). The ledger's
 * shieldBreak kind reads the same rule (serve_ledger_more.go). A life that starts at zero has none
 * until its shield has been up.
 */
export function shieldBreaks(slot: number, points: readonly { t: number; sh?: number }[], xuid?: string): ShieldBreak[] {
  const out: ShieldBreak[] = []
  let up = false
  for (const p of points) {
    if (p.sh === undefined) continue
    if (p.sh > EPS) up = true
    else if (up) {
      out.push({ slot, ...(xuid ? { xuid } : {}), t: p.t })
      up = false
    }
  }
  return out
}

/**
 * shieldSamplesOf: the shield measurements of a life's readings (those that carry one): its points, or
 * its `vitals` (schema 148: every i4/i5 record, a seated player's included). `records`, when given, are
 * the life's other records (its points): `after` is then the next of either, so a reading the vitals
 * list holds alone (no position sent) is not read as a film gap.
 */
export function shieldSamplesOf(
  points: readonly { t: number; sh?: number }[],
  records?: readonly { t: number }[],
): ShieldSamples {
  const out: ShieldSamples = { t: [], v: [], after: [] }
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (p.sh === undefined) continue
    out.t.push(p.t)
    out.v.push(p.sh)
    let after = i + 1 < points.length ? points[i + 1].t : Infinity
    if (records) {
      const j = lastIndexAt(records, p.t) + 1
      if (j < records.length) after = Math.min(after, records[j].t)
    }
    out.after.push(after)
  }
  return out
}
