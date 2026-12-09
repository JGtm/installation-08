// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * slowFrames3d.ts — a ring of the slow frames, so each miss can name its own cause.
 *
 * The viewer must hold 16.7 ms a frame. The medians are fine; the misses are single frames of
 * 25-60 ms, and the profile's smoothed step averages (and the pass draw counts) cannot say why a
 * GIVEN frame was slow. This log keeps one small record per slow frame instead: which step ran
 * long on that frame, whether the film tick or the exposure meter fell in it, whether a shader
 * compile or a texture upload started, whether the film jumped (a seek), and how long the browser
 * withheld the frame from us.
 *
 * A frame is recorded when its whole `render` call took more than `SLOW_MS` (20 ms) OR the gap
 * from the previous `render` call's start was more than `SLOW_GAP_MS` (25 ms) — the second
 * catches a frame the tab or the compositor starved, which no step inside `render` can show.
 *
 * Read it from the console (`replayScene3d` publishes it, the screen's frames only):
 *   window.__it3dSlowFrames.summary() — over the ring: the share of records with tick / metered /
 *   newPrograms > 0 / newTextures > 0 / seeked, and the mean of each step and pass.
 *   window.__it3dSlowFrames.last()   — the records, newest first.
 *   window.__it3dSlowFrames.clear()  — empty the ring (the counters keep counting).
 *
 * Cost while nothing is slow: a comparison and two counter writes per frame, no allocation (the
 * ring's records and their arrays are reused; a record's `passes` array is taken once from a
 * shared pool by the first record that has passes, and never again).
 */
import { PASS_COST_NAMES, PROFILE_STEPS } from './renderProfile3d'

/** A frame is recorded when its whole `render` call (ms, wall) exceeds this. */
export const SLOW_MS = 20
/** ... or the gap (ms) since the previous `render` call started exceeds this. */
export const SLOW_GAP_MS = 25
/** The ring keeps the last slow frames. */
const RING_SIZE = 50

/**
 * One slow frame. `steps` and `passes` are plain number arrays in `PROFILE_STEPS`'s and
 * `PASS_COST_NAMES`'s order; `passes` is null when the frame has no per-frame pass times.
 */
export interface SlowFrameRecord {
  /** The wall time (ms, `performance.now()`) the frame started. */
  at: number
  /** The whole `render` call (ms, wall). */
  ms: number
  /** The gap (ms) since the previous `render` call started. */
  gap: number
  /** Each step's RAW, unsmoothed duration (ms), in `PROFILE_STEPS`'s order. */
  steps: number[]
  /** Each pass's CPU time (ms) of this frame, in `PASS_COST_NAMES`'s order; null when unknown. */
  passes: number[] | null
  /** The film tick ran on this frame (`filmTick3d`). */
  tick: boolean
  /** The exposure meter drew on this frame. */
  metered: boolean
  /** The renderer's program count after this frame. */
  programs: number
  /** The programs gained since the previous frame (a shader compile). */
  newPrograms: number
  /** The renderer's texture count after this frame. */
  textures: number
  /** The textures gained since the previous frame (an upload). */
  newTextures: number
  /** The frame's draw calls (`renderer.info.render.calls`). */
  calls: number
  /** The film frame the view posed at. */
  film: number
  /** The film frame jumped more than 2 frames from the previous call's (a seek). */
  seeked: boolean
}

/** The shares of the ring's records that show each cause. */
export interface SlowFrameShares { tick: number; metered: number; newPrograms: number; newTextures: number; seeked: number }

/** Over the ring: how many records there are, the share of records showing each cause, and the mean of each step (all records) and pass (the records that have passes). */
export interface SlowFrameSummary {
  count: number
  shares: SlowFrameShares
  steps: number[]
  passes: number[] | null
}

/** A frame's numbers as the scene hands them in: `render` times `ms` and `gap` itself, the rest it already knows. */
export interface SlowFrameInput {
  at: number
  ms: number
  gap: number
  steps: Float32Array
  passes: number[] | null
  tick: boolean
  metered: boolean
  programs: number
  newPrograms: number
  textures: number
  newTextures: number
  calls: number
  film: number
  seeked: boolean
}

/**
 * SlowFrameRing — the last `RING_SIZE` slow frames, newest first, with the frame counters.
 * `record` is the pure API: `frames` always counts, and a record is written only over the
 * thresholds (`SLOW_MS`, `SLOW_GAP_MS`), into a reused slot (no allocation after the ring fills).
 */
export class SlowFrameRing {
  /** The ring's records, newest first (index 0). Pre-allocated to `RING_SIZE`; `count` is the
   * number of valid records (the rest are unused slots). */
  readonly records: SlowFrameRecord[] = []
  frames = 0
  slow = 0
  private count = 0

  constructor() {
    for (let i = 0; i < RING_SIZE; i++) {
      // Each slot pre-builds its `steps`; a `passes` array is taken from the shared pool below
      // only by the first record that has passes.
      this.records.push({ at: 0, ms: 0, gap: 0, steps: new Array<number>(PROFILE_STEPS.length), passes: null, tick: false, metered: false, programs: 0, newPrograms: 0, textures: 0, newTextures: 0, calls: 0, film: 0, seeked: false })
    }
  }

  /** Count this frame; record it when `input.ms > SLOW_MS` or `input.gap > SLOW_GAP_MS`. */
  record(input: SlowFrameInput): void {
    this.frames++
    if (input.ms <= SLOW_MS && input.gap <= SLOW_GAP_MS) return
    this.slow++
    // Newest first: shift the valid records one slot toward the tail (the oldest falls off the
    // end once full), then write the new record at index 0.
    const n = this.count
    if (n >= RING_SIZE) {
      // Full: move records[0..n-2] to records[1..n-1] (the oldest, records[n-1], is dropped).
      for (let i = n - 1; i > 0; i--) {
        const from = this.records[i - 1]
        const to = this.records[i]
        to.at = from.at; to.ms = from.ms; to.gap = from.gap
        for (let j = 0; j < to.steps.length; j++) to.steps[j] = from.steps[j]
        to.passes = from.passes; from.passes = null
        to.tick = from.tick; to.metered = from.metered
        to.programs = from.programs; to.newPrograms = from.newPrograms
        to.textures = from.textures; to.newTextures = from.newTextures
        to.calls = from.calls; to.film = from.film; to.seeked = from.seeked
      }
    } else {
      // Filling: move records[0..n-1] to records[1..n] (the new record goes to records[0]).
      for (let i = n; i > 0; i--) {
        const from = this.records[i - 1]
        const to = this.records[i]
        to.at = from.at; to.ms = from.ms; to.gap = from.gap
        for (let j = 0; j < to.steps.length; j++) to.steps[j] = from.steps[j]
        to.passes = from.passes; from.passes = null
        to.tick = from.tick; to.metered = from.metered
        to.programs = from.programs; to.newPrograms = from.newPrograms
        to.textures = from.textures; to.newTextures = from.newTextures
        to.calls = from.calls; to.film = from.film; to.seeked = from.seeked
      }
      this.count = n + 1
    }
    const rec = this.records[0]
    rec.at = input.at
    rec.ms = input.ms
    rec.gap = input.gap
    const steps = rec.steps
    for (let i = 0; i < steps.length; i++) steps[i] = input.steps[i]
    const passes = input.passes
    if (passes) {
      if (!rec.passes) {
        const taken = pool.pop()
        rec.passes = taken !== undefined ? taken : new Array<number>(passes.length)
      }
      for (let i = 0; i < passes.length; i++) rec.passes[i] = passes[i]
    } else if (rec.passes) {
      pool.push(rec.passes)
      rec.passes = null
    }
    rec.tick = input.tick
    rec.metered = input.metered
    rec.programs = input.programs
    rec.newPrograms = input.newPrograms
    rec.textures = input.textures
    rec.newTextures = input.newTextures
    rec.calls = input.calls
    rec.film = input.film
    rec.seeked = input.seeked
  }

  /** The ring's records, newest first (`records[0..count-1]`). */
  last(): readonly SlowFrameRecord[] {
    return this.records
  }

  /** Empty the ring; the counters keep counting. */
  clear(): void {
    this.count = 0
  }

  /** Fill `summaryData` (the console reads it right after); a fresh object is built only when the ring empties it. */
  summary(): SlowFrameSummary {
    const out = this.summaryData
    const n = this.count
    if (n === 0) {
      const shares: SlowFrameShares = { tick: 0, metered: 0, newPrograms: 0, newTextures: 0, seeked: 0 }
      const steps = new Array<number>(PROFILE_STEPS.length).fill(0)
      this.summaryData = { count: 0, shares, steps, passes: null }
      return this.summaryData
    }
    const shares = out.shares
    out.count = n
    shares.tick = shares.metered = shares.newPrograms = shares.newTextures = shares.seeked = 0
    let withPassesCount = 0 // the records that have pass times (the pass mean is over them alone)
    for (let i = 0; i < out.steps.length; i++) out.steps[i] = 0
    const withPasses = this.anyPasses(n)
    if (withPasses) {
      if (out.passes === null || out.passes.length !== PASS_COST_NAMES.length) out.passes = new Array<number>(PASS_COST_NAMES.length)
      for (let i = 0; i < out.passes.length; i++) out.passes[i] = 0
    } else out.passes = null
    for (let k = 0; k < n; k++) {
      const r = this.records[k]
      if (r.tick) shares.tick++
      if (r.metered) shares.metered++
      if (r.newPrograms > 0) shares.newPrograms++
      if (r.newTextures > 0) shares.newTextures++
      if (r.seeked) shares.seeked++
      const steps = r.steps
      for (let i = 0; i < steps.length; i++) out.steps[i] += steps[i]
      const passes = r.passes
      const means = out.passes
      if (passes && means) {
        for (let i = 0; i < passes.length; i++) means[i] += passes[i]
        withPassesCount++
      }
    }
    for (let i = 0; i < out.steps.length; i++) out.steps[i] /= n
    const means = out.passes
    if (means && withPassesCount > 0) for (let i = 0; i < means.length; i++) means[i] /= withPassesCount
    shares.tick /= n
    shares.metered /= n
    shares.newPrograms /= n
    shares.newTextures /= n
    shares.seeked /= n
    return out
  }

  private anyPasses(n: number): boolean {
    for (let k = 0; k < n; k++) if (this.records[k].passes) return true
    return false
  }

  private summaryData: SlowFrameSummary = {
    count: 0,
    shares: { tick: 0, metered: 0, newPrograms: 0, newTextures: 0, seeked: 0 },
    steps: new Array<number>(PROFILE_STEPS.length).fill(0),
    passes: null,
  }
}

/** The `passes` arrays a record gives up, so the next one that needs them takes them (no allocation per record). */
const pool: number[][] = []

/** The window the scene publishes (`replayScene3d`) on `window.__it3dSlowFrames`. */
export interface SlowFrameWindow {
  frames: number
  slow: number
  threshold: { ms: number; gap: number }
  last: () => readonly SlowFrameRecord[]
  clear: () => void
  summary: () => SlowFrameSummary
}
