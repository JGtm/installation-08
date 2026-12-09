// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * soundListenerOf.ts — THE FILM EXPORT'S SOUND LISTENER over film time, from the export camera.
 *
 * The page's listener is its camera (`scene3d/soundListener3d.listenerOfCamera`: position with
 * height, and heading), whatever the mode: first person, third person behind the spring arm, the
 * free or scripted camera, a vehicle, the death camera. The export's is the camera its own picture
 * uses, read at each exported frame (`ReplayExportScene3d.listenerTrack`) and looked up here by film
 * time. It replaces a reconstruction from the followed player's track, which had no height and
 * stood at the player in every mode.
 */
import type { SoundListener } from './soundSpatial'

/** One exported frame's listener at its film time (ms). */
export interface ListenerSample {
  ms: number
  listener: SoundListener
}

/**
 * listenerAtOfTrack — the listener of the exported frame nearest a film time (the camera holds
 * between two frames, as the page's listener holds between two animation frames); before the
 * first or after the last, that frame's. Null without a sample.
 */
export function listenerAtOfTrack(samples: readonly ListenerSample[]): (ms: number) => SoundListener | null {
  const sorted = [...samples].sort((a, b) => a.ms - b.ms)
  return (ms: number) => {
    if (sorted.length === 0) return null
    let lo = 0
    let hi = sorted.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid].ms < ms) lo = mid + 1
      else hi = mid
    }
    const prev = lo > 0 ? sorted[lo - 1] : null
    const best = prev && ms - prev.ms <= sorted[lo].ms - ms ? prev : sorted[lo]
    return best.listener
  }
}
