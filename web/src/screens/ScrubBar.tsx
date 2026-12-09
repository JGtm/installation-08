// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ScrubBar — the viewer's timeline: a ruler (minute labels, 10 s / 30 s / 60 s ticks, the gold
 * progress line) over a thick lane, one row per enabled mark kind (`timelineLane`), tinted with
 * the followed player's team color. A kill draws a tick and its reticle (the weapon named in the
 * hover text), a medal a tick and the medal art, a death the dark block of the player's respawn
 * and its red X, every other kind a tick and its glyph (`markStyles`). The whole lane darkens across each of the player's deaths. A
 * white playhead runs down through ruler and lane, with the gold clock tab riding it.
 *
 * Click or drag anywhere on ruler or lane to seek (the pointer is captured, so a drag keeps
 * following outside the bar); Home and End on the keyboard. A mark is its own hit target: clicking
 * it seeks `MARK_LEAD_SECONDS` before the event (or hands it to `onPickEvent`) and never starts a
 * drag. Hovering a mark names it and its clock (the browser's tooltip: the lane clips).
 *
 * The bar stays one tab stop; `[` and `]` (the viewer's shortcuts) step through the marks.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import { formatClock, frameToMs, framesPerSecond } from '../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../lib/replay/replayNormalize'
import { markGlyphClass } from './markStyles'
import { clampUnit, frameAt, fractionAtFrame } from './scrubMath'
import type { PlayerEvent, ScrubMark } from './scrubMarks'
import { laneHeight, laneKinds, laneRows, rulerTicks, type LaneSpan } from './timelineLane'

export interface ScrubBarProps {
  doc: ReplayDocumentReady
  frame: number
  /** The events the marks filter checked, in time order. */
  events: readonly PlayerEvent[]
  /** The kinds the marks filter has on: each gets a row, even while it has no event. */
  kinds?: readonly string[]
  /** The followed player's dead stretches (death to next life), as bar fractions. */
  dead?: readonly LaneSpan[]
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

/** A glyph's size in the lane: the same as in the row key column (`.bc-tl-keys`), so a kind's
 *  shape reads the same in both (Jordan, 2026-12-09: larger in the lane looked bad). */
export const LANE_GLYPH_PX = 14

/** The art's sizes in px: a glyph (the kill reticle, the death X, every other kind's shape) at
 *  LANE_GLYPH_PX in every row; medal art nearly fills its row, `row - 2` square (at most 34): 26 px
 *  in a 28 px row. */
export function laneArtSizes(rowPx: number): { medal: number; glyph: number } {
  const row = Math.floor(rowPx)
  return { medal: Math.min(34, Math.max(10, row - 2)), glyph: LANE_GLYPH_PX }
}

type ArtSizes = ReturnType<typeof laneArtSizes>

/** What a mark draws after its tick: the art of a medal (each event of a group, in a row), else
 *  its kind's glyph (a kill's reticle: the weapon is named in the hover text, not pictured). */
function MarkArt({ mark, icon }: { mark: ScrubMark; icon: ArtSizes }) {
  if (mark.style === 'medal' && mark.events.some((e) => e.medalUrl)) {
    return (
      <>
        {mark.events.map((e, i) => (e.medalUrl
          ? <img key={i} src={e.medalUrl} alt="" width={icon.medal} height={icon.medal} className="bc-lane-art" loading="lazy" decoding="async" />
          : <i key={i} className={`bc-mark-glyph ${markGlyphClass('medal')}`} />))}
      </>
    )
  }
  return <i className={`bc-mark-glyph ${markGlyphClass(mark.style)}`} />
}

function Mark({ mark, icon, onScrub, onPick }: { mark: ScrubMark; icon: ArtSizes; onScrub: (frame: number) => void; onPick?: (event: PlayerEvent) => void }) {
  const death = mark.style === 'death'
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`bc-scrub-mark bc-lane-mark${death ? ' bc-lane-mark-death' : ''}${mark.events.length > 1 ? ' bc-scrub-many' : ''}`}
      style={{ left: `${mark.fraction * 100}%` }}
      title={mark.title}
      aria-label={mark.title.replace(/\n/g, '; ')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); if (onPick) onPick(mark.events[0]); else onScrub(mark.frame) }}
    >
      {!death && <span className="bc-lane-tick" aria-hidden="true" />}
      <MarkArt mark={mark} icon={icon} />
    </button>
  )
}

export function ScrubBar({ doc, frame, events, kinds = [], dead = [], onScrub, onScrubbingChange, onPickEvent }: ScrubBarProps) {
  const barRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const last = doc.frameCount - 1
  const fps = framesPerSecond(doc)
  const width = useBarWidth(barRef)
  const durationMs = frameToMs(Math.max(0, last), doc)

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

  const rowKinds = useMemo(() => laneKinds(kinds, events), [kinds, events])
  const rows = useMemo(() => laneRows(rowKinds, events, { fps, frameCount: doc.frameCount }, width), [rowKinds, events, fps, doc.frameCount, width])
  const ticks = useMemo(() => rulerTicks(durationMs), [durationMs])
  const height = laneHeight(Math.max(1, rows.length))
  const rowPx = height / Math.max(1, rows.length)
  const icon = laneArtSizes(rowPx)
  const fraction = fractionAtFrame(frame, doc.frameCount)
  const pct = `${fraction * 100}%`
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
      style={{ '--bc-lane-h': `${height}px`, '--bc-lane-glyph': `${icon.glyph}px` } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <div className="bc-tl-ruler" aria-hidden="true">
        {ticks.map((t) => (
          <i key={t.fraction} className={`bc-tl-tick bc-tl-tick-${t.size}`} style={{ left: `${t.fraction * 100}%` }} />
        ))}
        {ticks.filter((t) => t.label).map((t) => (
          <span key={`l${t.fraction}`} className="bc-tl-label" style={{ left: `${t.fraction * 100}%` }}>{t.label}</span>
        ))}
        <div className="bc-scrub-played" style={{ width: pct }} />
      </div>
      <div className="bc-tl-lane">
        {rows.map((row) => (
          <div key={row.kind} className="bc-tl-row" data-kind={row.kind}>
            {row.kind === 'death' && dead.map((s) => (
              <i key={s.from} className="bc-tl-block" style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }} />
            ))}
            {row.marks.map((mark) => <Mark key={mark.key} mark={mark} icon={icon} onScrub={onScrub} onPick={onPickEvent} />)}
          </div>
        ))}
        {dead.map((s) => (
          <i key={`d${s.from}`} className="bc-tl-dead" style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }} />
        ))}
      </div>
      <div className="bc-scrub-head" style={{ left: pct }} />
      <div className="bc-tl-tab" style={{ left: `clamp(40px, ${pct}, calc(100% - 40px))` }} aria-hidden="true">
        <span className="bc-tl-tab-grip" />
        <span>{clock}</span>
        <span className="bc-tl-tab-grip" />
      </div>
    </div>
  )
}
