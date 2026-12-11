// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * usePlayerMarks — the timeline events for the scrub bar (`scrubMarks`) and the previous / next
 * step the `[` / `]` keys and the bar's buttons share: the events the marks filter checked
 * (`useTimelineMarks.events`), the selected player's kills, deaths and medals plus every checked
 * match kind. A step or a mark's click seeks to `MARK_LEAD_SECONDS` before the event and then
 * calls `onReach` with it; whether the reach also frames it with the camera is the caller's
 * (`useFinderMode.frameEventSpec`): with Finder off, only a match event tied to a film object
 * (a grenade's flight, a kill's victim) moves the camera.
 */
import { useCallback, type RefObject } from 'react'

import { framesPerSecond } from '../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../lib/replay/replayNormalize'
import { leadFrame, nextEvent, previousEvent, type PlayerEvent } from './scrubMarks'

export interface UsePlayerMarksParams {
  doc: ReplayDocumentReady
  /** The events the marks filter checked, in time order. */
  events: readonly PlayerEvent[]
  frameRef: RefObject<number>
  onSeek: (frame: number) => void
  /** Called with the event a step or a mark reached, after the seek. */
  onReach?: (event: PlayerEvent) => void
}

export function usePlayerMarks(p: UsePlayerMarksParams): {
  events: readonly PlayerEvent[]
  stepEvent: (direction: -1 | 1) => void
  reach: (event: PlayerEvent) => void
} {
  const { doc, events, frameRef, onSeek, onReach } = p
  const reach = useCallback((event: PlayerEvent) => {
    onSeek(leadFrame(event.ms, framesPerSecond(doc), doc.frameCount))
    onReach?.(event)
  }, [doc, onSeek, onReach])
  const stepEvent = useCallback(
    (direction: -1 | 1) => {
      const fps = framesPerSecond(doc)
      const frame = frameRef.current ?? 0
      const target = direction > 0 ? nextEvent(events, frame, fps, doc.frameCount) : previousEvent(events, frame, fps, doc.frameCount)
      if (target) reach(target)
    },
    [doc, events, frameRef, reach],
  )
  return { events, stepEvent, reach }
}
