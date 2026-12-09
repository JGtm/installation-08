// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ScrubBar — the player's scrub bar: our own slider element with the played part and the head,
 * and the events the marks filter checked (`scrubMarks`) as marks: the player's medals in a lane
 * above the track, his deaths in a lane below it, his kills and every match kind on the track.
 * Each mark's glyph is its kind's shape and color (`markStyles`). Click or drag the track to
 * seek (the pointer is captured, so a drag keeps following outside the bar); Home and End on the
 * keyboard. A mark is its own hit target, wider than what it draws: clicking it seeks
 * `MARK_LEAD_SECONDS` before the event and never starts a track drag. Hovering a mark shows what
 * it is and its clock.
 *
 * The bar stays one tab stop; `[` and `]` (the viewer's shortcuts) step through the marks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { formatClock, frameToMs, framesPerSecond } from '../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../lib/replay/replayNormalize'
import { markGlyphClass } from './markStyles'
import { clampUnit, frameAt, fractionAtFrame } from './scrubMath'
import { groupMarks, type PlayerEvent, type ScrubMark } from './scrubMarks'

/** Past this bar position a mark's tooltip opens leftward, so it stays inside the bar. */
const TIP_FLIP_FRACTION = 0.75

export interface ScrubBarProps {
  doc: ReplayDocumentReady
  frame: number
  /** The events the marks filter checked, in time order. */
  events: readonly PlayerEvent[]
  onScrub: (frame: number) => void
  onScrubbingChange?: (scrubbing: boolean) => void
  /** A mark's click, with its first event (the page seeks, and frames it only while Finder mode
   *  is on); absent: the mark seeks. */
  onPickEvent?: (event: PlayerEvent) => void
}

/** The bar's width in px, followed as it resizes; Infinity until measured (no grouping). */
function useBarWidth(barRef: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY)
  useEffect(() => {
    const bar = barRef.current
    if (!bar || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      setWidth(w > 0 ? w : Number.POSITIVE_INFINITY)
    })
    observer.observe(bar)
    return () => observer.disconnect()
  }, [barRef])
  return width
}

function Mark({ mark, onScrub, onPick }: { mark: ScrubMark; onScrub: (frame: number) => void; onPick?: (event: PlayerEvent) => void }) {
  const many = mark.events.length > 1
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`bc-scrub-mark bc-scrub-lane-${mark.lane}${many ? ' bc-scrub-many' : ''}`}
      style={{ left: `${mark.fraction * 100}%` }}
      aria-label={mark.title.replace(/\n/g, '; ')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); if (onPick) onPick(mark.events[0]); else onScrub(mark.frame) }}
    >
      <i className={markGlyphClass(mark.style)} />
      <span className={`bc-scrub-mark-tip${mark.fraction > TIP_FLIP_FRACTION ? ' bc-scrub-mark-tip-end' : ''}`}>{mark.title}</span>
    </button>
  )
}

export function ScrubBar({ doc, frame, events, onScrub, onScrubbingChange, onPickEvent }: ScrubBarProps) {
  const barRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const last = doc.frameCount - 1
  const fps = framesPerSecond(doc)
  const width = useBarWidth(barRef)

  const seekAt = useCallback((clientX: number) => {
    const rect = barRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    onScrub(frameAt(clampUnit((clientX - rect.left) / rect.width), doc.frameCount))
  }, [doc.frameCount, onScrub])

  const endDrag = useCallback(() => {
    if (!dragging.current) return
    dragging.current = false
    onScrubbingChange?.(false)
  }, [onScrubbingChange])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.currentTarget.focus()
    dragging.current = true
    onScrubbingChange?.(true)
    seekAt(event.clientX)
    // Capture keeps a drag following outside the bar. It throws for a pointer the browser no
    // longer tracks (a synthetic or already-released one): the click has still sought.
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      endDrag()
    }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) seekAt(event.clientX)
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Home') { event.preventDefault(); onScrub(0) }
    else if (event.key === 'End') { event.preventDefault(); onScrub(last) }
  }

  const marks = useMemo(() => groupMarks(events, { fps, frameCount: doc.frameCount }, width), [events, fps, doc.frameCount, width])
  const fraction = fractionAtFrame(frame, doc.frameCount)
  const clock = formatClock(frameToMs(frame, doc))
  return (
    <div
      ref={barRef}
      role="slider"
      aria-label="Match time"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={Math.round(frame)}
      aria-valuetext={clock}
      data-replay-timeline=""
      tabIndex={0}
      title="Click or drag to seek. Marks: the events the Marks filter checked; [ and ] step through them"
      className="bc-scrub"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <div className="bc-scrub-track" />
      <div className="bc-scrub-played" style={{ width: `${fraction * 100}%` }} />
      <div className="bc-scrub-head" style={{ left: `${fraction * 100}%` }} />
      {marks.map((mark) => <Mark key={mark.key} mark={mark} onScrub={onScrub} onPick={onPickEvent} />)}
    </div>
  )
}
