// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * effectCost3d.ts — the frame's `act` step (`renderProfile3d`), broken down by action layer and by
 * effect: which layers and which effects spend the main thread's CPU time.
 *
 * Measuring follows the GPU timers' switch (`perfMeasure3d`: the meter shown, or
 * `window.__it3dPerfOn === true`), read once a frame in `costFrameEnd`. Off, every `costStart` is one
 * boolean check returning 0 and every `costEnd` returns on that 0: no `performance.now()`, no
 * allocation. A row (`CostRow`) is made once per layer or per effect (`costRow`, called where the
 * layer is built or where the effect is first met) and held by its caller, so a timed call never
 * builds a key string.
 *
 * Rows nest: a layer's row (`layer` = its class name, `effect` = '*') holds the time of its effects'
 * rows, and a generator row (`layer` = 'gen:<pool prefix>') is inside the effect that played it. Do
 * not add rows across those levels.
 *
 * Console: `window.__it3dEffectCosts(n)` lists the rows by their mean ms a frame over the last
 * `COST_WINDOW` frames; `window.__it3dEffectCostsReset()` starts over (`theater.mjs effects`).
 */

import { perfMeasurementWanted } from './perfMeasure3d'

/** The frames the window means are taken over (about 4 s at 60 fps). */
export const COST_WINDOW = 240
const SMOOTHING = 0.1

export interface CostRow {
  readonly key: string
  readonly layer: string
  readonly effect: string
  readonly label: string
  /** The frame in progress: ms, calls, particles, calls reported visible, calls reporting visibility at all, distance sum and count. */
  fMs: number
  fPlays: number
  fParticles: number
  fVisible: number
  fCullKnown: number
  fDist: number
  fDistN: number
  /** Smoothed ms a frame (0.1 a frame, as `renderProfile3d`). */
  smoothMs: number
  /** Frames in which the row was called at least once, since the last reset. */
  frames: number
  /** The window's rings, one slot a frame. */
  readonly wMs: Float32Array
  readonly wPlays: Float32Array
  readonly wParticles: Float32Array
  readonly wVisible: Float32Array
  readonly wCullKnown: Float32Array
  /** The last frame's mean camera distance (NaN: none reported). */
  distance: number
}

export interface EffectCostReport {
  key: string
  layer: string
  effect: string
  label: string
  /** Mean ms a frame over the window (frames without a call count as 0). */
  ms: number
  /** Smoothed ms a frame. */
  smoothMs: number
  /** Mean calls (plays) a frame over the window. */
  plays: number
  /** Mean particles written a frame over the window. */
  particles: number
  /** Mean calls a frame reported visible (null: the engine does not know visibility). */
  visible: number | null
  /** Frames seen (called at least once) since the last reset. */
  frames: number
  /** The last called frame's mean camera distance (null: none reported). */
  distance: number | null
}

const rows = new Map<string, CostRow>()
const list: CostRow[] = []
let on = false
/** Frames folded since the last reset (the window holds min(this, COST_WINDOW)). */
let folded = 0

/** costRow: the row for `layer` and `effect` (made on first ask, the same object after). Call it once, never per frame. */
export function costRow(layer: string, effect: string, label = ''): CostRow {
  const key = `${layer}|${effect}`
  let row = rows.get(key)
  if (!row) {
    row = {
      key, layer, effect, label,
      fMs: 0, fPlays: 0, fParticles: 0, fVisible: 0, fCullKnown: 0, fDist: 0, fDistN: 0,
      smoothMs: 0, frames: 0, distance: NaN,
      wMs: new Float32Array(COST_WINDOW), wPlays: new Float32Array(COST_WINDOW), wParticles: new Float32Array(COST_WINDOW),
      wVisible: new Float32Array(COST_WINDOW), wCullKnown: new Float32Array(COST_WINDOW),
    }
    rows.set(key, row)
    list.push(row)
  }
  return row
}

/** costOn: whether this frame is measured (cheap; callers may use it to skip a cost row lookup). */
export function costOn(): boolean {
  return on
}

/** costStart: the call's start instant, 0 when measuring is off. */
export function costStart(): number {
  return on ? performance.now() : 0
}

/**
 * costEnd closes a call of `row` started at `start` (`costStart`; 0 does nothing): its particles
 * written, whether it is visible (undefined: the engine does not know), and the camera's distance to
 * it (NaN: not given).
 */
export function costEnd(row: CostRow, start: number, particles = 0, visible?: boolean, distance = NaN): void {
  if (start === 0) return
  row.fMs += performance.now() - start
  row.fPlays++
  row.fParticles += particles
  if (visible !== undefined) {
    row.fCullKnown++
    if (visible) row.fVisible++
  }
  if (distance === distance) { row.fDist += distance; row.fDistN++ }
}

/** costFrameEnd folds the frame's calls into every row's window and smoothing; called once a frame, after the `act` step. */
export function costFrameEnd(): void {
  if (on) {
    const slot = folded % COST_WINDOW
    for (const r of list) {
      r.wMs[slot] = r.fMs
      r.wPlays[slot] = r.fPlays
      r.wParticles[slot] = r.fParticles
      r.wVisible[slot] = r.fVisible
      r.wCullKnown[slot] = r.fCullKnown
      r.smoothMs += (r.fMs - r.smoothMs) * SMOOTHING
      if (r.fPlays > 0) {
        r.frames++
        r.distance = r.fDistN > 0 ? r.fDist / r.fDistN : NaN
      }
      r.fMs = r.fPlays = r.fParticles = r.fVisible = r.fCullKnown = r.fDist = r.fDistN = 0
    }
    folded++
  }
  on = perfMeasurementWanted()
}

/** costReset: every row back to zero (the rows themselves are kept: their holders still point at them). */
export function costReset(): void {
  folded = 0
  for (const r of list) {
    r.fMs = r.fPlays = r.fParticles = r.fVisible = r.fCullKnown = r.fDist = r.fDistN = 0
    r.smoothMs = 0
    r.frames = 0
    r.distance = NaN
    r.wMs.fill(0); r.wPlays.fill(0); r.wParticles.fill(0); r.wVisible.fill(0); r.wCullKnown.fill(0)
  }
}

function mean(a: Float32Array, n: number): number {
  let s = 0
  for (let i = 0; i < n; i++) s += a[i]
  return n > 0 ? s / n : 0
}

/** effectCosts: the `n` costliest rows by their window mean, ms descending. */
export function effectCosts(n = 40): EffectCostReport[] {
  const frames = Math.min(folded, COST_WINDOW)
  const out = list.map((r): EffectCostReport => {
    const known = mean(r.wCullKnown, frames)
    return {
      key: r.key, layer: r.layer, effect: r.effect, label: r.label,
      ms: mean(r.wMs, frames),
      smoothMs: r.smoothMs,
      plays: mean(r.wPlays, frames),
      particles: mean(r.wParticles, frames),
      visible: known > 0 ? mean(r.wVisible, frames) : null,
      frames: r.frames,
      distance: Number.isNaN(r.distance) ? null : r.distance,
    }
  })
  out.sort((a, b) => b.ms - a.ms)
  return out.slice(0, Math.max(0, n))
}

/** effectCostFrames: the frames the current window holds. */
export function effectCostFrames(): number {
  return Math.min(folded, COST_WINDOW)
}

/** setCostMeasuring forces measuring on or off until the next `costFrameEnd` (tests). */
export function setCostMeasuring(measuring: boolean): void {
  on = measuring
}

declare global {
  interface Window {
    __it3dEffectCosts?: (n?: number) => EffectCostReport[]
    __it3dEffectCostsReset?: () => void
  }
}

if (typeof window !== 'undefined') {
  window.__it3dEffectCosts = (n = 40) => effectCosts(n)
  window.__it3dEffectCostsReset = () => costReset()
}
