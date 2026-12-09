// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * translocatorLives.ts — WHEN A TRANSLOCATOR ANCHOR IS OUT, per carrier: the span its active effect
 * (86f92e61, its particles and its body shell) lives on him.
 *
 * The exe starts the active effect as it spawns the anchor and never stops it before the ability
 * ends (infinite-library docs/research/translocator.md, section 2; the end INFERRED). The film's
 * nearest facts:
 *  - A READ POSE (`riftPoses[]`): the life opens at the pose and closes at the end of the last
 *    station of its slot that follows it before the next pose (`riftStations`: the read deletion of
 *    the object, else the fallback).
 *    Match 41be1009's document (schema 136) reads it: the carried translocator's tracked object
 *    (its i28 stack, the anchor) is created at frame 969 at (11.354, 23.131, 0.414), the position
 *    its first teleport lands on.
 *  - NO POSE READ (an older document, or a film whose pose is not dated): the anchor provably
 *    exists at its first exchange's initiate (the teleport less the warmup), so a run of exchanges no
 *    pose governs opens its life there and closes at the end of its last station. FILL: the life
 *    starts late by the unknown time between the deployment and that first initiate.
 *
 * No three.js: dated spans, testable alone.
 */
import type { ReplayDocumentReady } from '../../../lib/replay/replayNormalize'
import type { RiftStation } from './riftStations'

/** One anchor's life on its carrier: frames t0 to t1, inclusive. */
export interface AnchorLife {
  slot: number
  t0: number
  t1: number
}

/**
 * anchorLives — every anchor life of the film (header), in no particular order. `stations`: the
 * film's `riftStations`; `warmupFrames`: the translocator's teleport warmup in frames (the
 * initiate's lead on the teleport).
 */
export function anchorLives(doc: ReplayDocumentReady, stations: readonly RiftStation[], warmupFrames: number): AnchorLife[] {
  const out: AnchorLife[] = []
  for (const p of doc.riftPoses) {
    const next = doc.riftPoses.filter((q) => q.slot === p.slot && q.t > p.t).reduce((m, q) => Math.min(m, q.t), Infinity)
    let t1 = -1
    for (const s of stations) if (s.slot === p.slot && s.t0 >= p.t && s.t0 < next) t1 = Math.max(t1, s.t1)
    if (t1 >= p.t) out.push({ slot: p.slot, t0: p.t, t1 })
  }
  const posed = (s: RiftStation) => out.some((l) => l.slot === s.slot && s.t0 >= l.t0 && s.t0 <= l.t1)
  const loose = stations.filter((s) => !posed(s)).sort((a, b) => a.slot - b.slot || a.t0 - b.t0)
  let run: AnchorLife | null = null
  for (const s of loose) {
    // An exchange that follows the previous station without a gap moves the same anchor.
    if (run && run.slot === s.slot && s.t0 <= run.t1 + 1) {
      run.t1 = Math.max(run.t1, s.t1)
      continue
    }
    run = { slot: s.slot, t0: Math.max(0, s.t0 - Math.max(0, warmupFrames)), t1: s.t1 }
    out.push(run)
  }
  return out
}

/** lifeAt — the life of slot `slot` covering `frame`, null for none. */
export function lifeAt(lives: readonly AnchorLife[], slot: number, frame: number): AnchorLife | null {
  for (const l of lives) if (l.slot === slot && frame >= l.t0 && frame <= l.t1) return l
  return null
}
