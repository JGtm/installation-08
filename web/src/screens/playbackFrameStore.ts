// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * playbackFrameStore — THE PLAYBACK FRAME, held outside React.
 *
 * During playback the film advances a frame every animation frame (~30 Hz). The 3D view reads
 * the frame from a ref (`frameRef`, per frame, no React); only the small displays (the clock,
 * the scrub position, the scoreboard) need React. Holding the frame in a `useState` made
 * `ReplayViewer` re-render on every doc frame (a 2026-11-28 CPU profile: ~1.7% of the main
 * thread per render). This store lets the viewer write the frame with `store.set` (notifying
 * only subscribers, and only when the value changes) while the components that display it
 * subscribe with `useFrame` (`useSyncExternalStore`).
 */
import { useSyncExternalStore } from 'react'

/** A playback frame held outside React: written by the playback loop and the viewer's seeks,
 *  read by the displays through `useFrame`. */
export interface PlaybackFrameStore {
  /** The last frame written. */
  get(): number
  /** Writes a frame; notifies the subscribers only when the value changes. */
  set(frame: number): void
  /** Subscribes to changes; returns the unsubscribe. */
  subscribe(callback: () => void): () => void
}

export function createFrameStore(initial: number): PlaybackFrameStore {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(frame: number) {
      if (frame === value) return
      value = frame
      for (const listener of listeners) listener()
    },
    subscribe(callback: () => void) {
      listeners.add(callback)
      return () => { listeners.delete(callback) }
    },
  }
}

/** Subscribes a component to a playback frame store: it re-renders only when the frame changes. */
export function useFrame(store: PlaybackFrameStore): number {
  return useSyncExternalStore(store.subscribe, store.get)
}
