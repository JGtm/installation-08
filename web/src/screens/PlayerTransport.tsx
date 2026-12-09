// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * PlayerTransport — the lower third of the player: the scrub bar (`ScrubBar`, with the events
 * the marks filter checked as marks, one shape and color per kind) and the controls row under
 * it.
 *
 * The row is three columns, `1fr auto 1fr`, so the clock sits dead center whatever the sides
 * hold:
 *  - left: the camera group, the POV picker first at the far left, then view (3D / 2D) and
 *    camera mode (the one home of every camera choice); then, hugging the clock, restart,
 *    previous event, play/pause and next event;
 *  - center: the clock;
 *  - right: hugging the clock, the marks controls (a "Marks" button whose menu checks the kinds
 *    the timeline draws, its rows carrying each kind's glyph so they double as the legend, and
 *    the "Finder" mode switch: while on, reaching an event frames it with the orbit camera),
 *    then the speed segments; at the far right, sound, then scoreboard, settings, video render
 *    and film export and fullscreen as icon buttons with hover tooltips.
 * In a narrow bar the clock takes a row of its own (still centered) and the two sides share the
 * row under it.
 *
 * There are no seek buttons: Left and Right seek from anywhere through the viewer's shortcuts.
 * It owns no playback state: every control calls back into the viewer. Left and Right are not
 * handled on the slider because those shortcuts already seek on them (handling them here too
 * would seek twice); the slider adds Home and End.
 */
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

import { useFrame, type PlaybackFrameStore } from './playbackFrameStore'
import { formatClock, frameToMs } from '../lib/replay/replayLogic'
import type { ReplayDocumentReady } from '../lib/replay/replayNormalize'
import { SPEED_MULTIPLIERS } from '../features/match-replay/settings/useReplaySettings'
import type { SceneView3d } from '../features/match-replay/scene3d/topDownLogic'
import type { CameraMode3d } from '../features/match-replay/scene3d/replayScene3d'
import { SCENE3D_TEXT } from '../features/match-replay/i18n/scene3dText'
import { ReplaySoundControls } from '../features/match-replay/sound/ReplaySoundControls'
import type { ReplaySound } from '../features/match-replay/sound/useReplaySound'
import { displayPlayerName } from '../lib/players/displayName'
import { rosterEntryKey } from '../lib/replay/rosterLogic'
import { ScrubBar } from './ScrubBar'
import { markGlyphClass } from './markStyles'
import { MARK_LEAD_SECONDS, type PlayerEvent } from './scrubMarks'
import type { PlayerMarkKind, TimelineMarks } from './useTimelineMarks'
import {
  CameraScriptIcon,
  ExitFullscreenIcon,
  ExportFilmIcon,
  ExportIcon,
  FullscreenIcon,
  IconButton,
  NextEventIcon,
  PauseIcon,
  PlayIcon,
  PrevEventIcon,
  RestartIcon,
  ScoreboardIcon,
  SettingsIcon,
} from './PlayerTransportIcons'

export interface PlayerTransportProps {
  doc: ReplayDocumentReady
  /** The playback frame, read through `useFrame` (an external store, not a per-render prop):
   *  this bar re-renders only when the frame changes. */
  frameStore: PlaybackFrameStore
  playing: boolean
  speed: number
  /** The followed player: null in free view (the picker then reads "Free camera"). */
  viewpoint: string | null
  cameraMode: CameraMode3d
  onSetCameraMode: (mode: CameraMode3d) => void
  /** The events the marks filter checked, drawn as scrub marks. */
  events: readonly PlayerEvent[]
  /** Seeks to the previous (-1) or next (1) event. */
  onStepEvent: (direction: -1 | 1) => void
  /** A scrub mark's click with its event (seek, and frame only while Finder mode is on). */
  onPickEvent?: (event: PlayerEvent) => void
  /** The marks filter: which kinds the timeline draws (`useTimelineMarks`). */
  timeline?: TimelineMarks
  /** Finder mode: reaching an event frames it with the orbit camera (`useFinderMode`). */
  finderOn: boolean
  onToggleFinder: () => void
  sound: ReplaySound
  onTogglePlay: () => void
  onRestart: () => void
  onSetSpeed: (speed: number) => void
  onSetViewpoint: (xuid: string | null) => void
  view: SceneView3d
  onSetView: (view: SceneView3d) => void
  onScrub: (frame: number) => void
  onToggleScoreboard: () => void
  scoreboardOn: boolean
  onToggleSettings: () => void
  settingsRef: RefObject<HTMLButtonElement | null>
  /** Toggles the camera-script panel; the button is shown only when this is given (the 3D view). */
  onToggleCamera?: () => void
  /** The camera-script panel is open (the button is pressed). */
  cameraOpen?: boolean
  onToggleExport: () => void
  exportDisabled: boolean
  /** The running export's progress (0..100), null when none runs: the button carries it, so
   *  closing the dialog mid-export never loses the way back to its Cancel. */
  exportProgress?: number | null
  /** Saves the open match as a `.film` file (the server's native save dialog); the button is
   *  disabled while it runs and the result is reported to the screen. */
  onExportFilm: () => void
  exportFilmBusy: boolean
  onToggleFullscreen: () => void
  fullscreenActive: boolean
  onScrubbingChange?: (scrubbing: boolean) => void
  /** The transport's own element, for the player's safe insets in fullscreen (`usePlayerChromeInsets`). */
  rootRef?: RefObject<HTMLDivElement | null>
}

const CAMERA_TEXT = SCENE3D_TEXT.en
/** The bar shows the short name; the full one is the accessible name and leads the tooltip. */
const CAMERA_MODES: { mode: CameraMode3d; short: string; name: string; title: string }[] = [
  { mode: 'fp', short: CAMERA_TEXT.cameraFirstShort, name: CAMERA_TEXT.cameraFirst, title: `${CAMERA_TEXT.cameraFirst} (1)` },
  { mode: 'tp', short: CAMERA_TEXT.cameraThirdShort, name: CAMERA_TEXT.cameraThird, title: `${CAMERA_TEXT.cameraThird} (2)` },
  { mode: 'free', short: CAMERA_TEXT.cameraFreeShort, name: CAMERA_TEXT.cameraFree, title: `${CAMERA_TEXT.cameraFree} (3). ${CAMERA_TEXT.cameraFreeHint}` },
  { mode: 'orbit', short: CAMERA_TEXT.cameraOrbitShort, name: CAMERA_TEXT.cameraOrbit, title: `${CAMERA_TEXT.cameraOrbit} (4). ${CAMERA_TEXT.cameraOrbitHint}` },
]

type CameraGroupProps = Pick<
  PlayerTransportProps,
  'doc' | 'viewpoint' | 'cameraMode' | 'onSetCameraMode' | 'onSetViewpoint' | 'view' | 'onSetView'
>

/** The camera group: POV (at the bar's far left), view (3D / 2D), camera mode. In 2D the mode
 *  segment is disabled (kept in place, so the bar does not jump); the POV picker still chooses
 *  whom the 2D cut follows. */
function CameraGroup({ doc, viewpoint, cameraMode, onSetCameraMode, onSetViewpoint, view, onSetView }: CameraGroupProps) {
  const in2d = view === 'top'
  return (
    <div className="bc-ctl-group bc-camera" role="group" aria-label={CAMERA_TEXT.cameraGroup}>
      <select
        className="bc-pov"
        value={viewpoint ?? ''}
        onChange={(event) => onSetViewpoint(event.target.value || null)}
        aria-label="Viewpoint"
        title="The followed player; Free camera follows no one"
      >
        <option value="">Free camera</option>
        {/* A bot has no xuid: it is followed by its `bot:<name>` key, the key of its 3D player. */}
        {doc.roster.map((entry) => {
          const key = rosterEntryKey(entry)
          return key ? <option key={key} value={key}>{displayPlayerName(entry.name, entry.xuid)}</option> : null
        })}
      </select>
      <div className="bc-seg" role="group" aria-label="View" title="View (V)">
        <button type="button" className={view === '3d' ? 'on' : ''} aria-pressed={view === '3d'} onClick={() => onSetView('3d')}>3D</button>
        <button type="button" className={in2d ? 'on' : ''} aria-pressed={in2d} onClick={() => onSetView('top')}>2D</button>
      </div>
      <div className="bc-seg" role="group" aria-label="Camera mode">
        {CAMERA_MODES.map(({ mode, short, name, title }) => (
          <button
            key={mode}
            type="button"
            className={mode === cameraMode ? 'on' : ''}
            aria-pressed={mode === cameraMode}
            aria-label={name}
            disabled={in2d}
            title={in2d ? `${name}: camera modes apply to the 3D view` : title}
            onClick={() => onSetCameraMode(mode)}
          >
            {short}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The player's own mark kinds, in menu order. */
const PLAYER_MARK_ROWS: { kind: PlayerMarkKind; label: string }[] = [
  { kind: 'kill', label: 'Kills' },
  { kind: 'death', label: 'Deaths' },
  { kind: 'medal', label: 'Medals' },
]

/** A search's match count, as the popover's header reads it: "No matches", "1 match", "12 matches". */
function matchCountLabel(count: number): string {
  if (count === 0) return 'No matches'
  return `${count} match${count === 1 ? '' : 'es'}`
}

/** The marks controls: "Marks" opens the kinds the timeline draws (the rows carry each kind's
 *  glyph, so the menu doubles as the legend; a checked kind with several types narrows to one),
 * a keyword search box above them (typing selects every matching ledger event instead, AND-ing
 * several words; clearing it returns to the checked kinds), and "Finder" switches the mode in
 * which reaching an event frames it with the orbit camera. The menu closes on a click outside
 * it and on Escape; the search box itself keeps Escape (it blurs instead, see `onKeyDown`) and
 * every other key from the viewer's shortcuts, being a plain `<input>` (`isEditableTarget`). */
function MarksControls({ timeline, finderOn, onToggleFinder, canFinder }: {
  timeline: TimelineMarks
  finderOn: boolean
  onToggleFinder: () => void
  /** The 3D view: Finder frames with the orbit camera, which the 2D view does not have. */
  canFinder: boolean
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="bc-ctl-group bc-marks" ref={rootRef} role="group" aria-label="Timeline marks">
      <div className="bc-seg">
        <button
          type="button"
          className={open ? 'on' : ''}
          aria-expanded={open}
          title="Marks: which events the timeline shows; the glyphs are the legend"
          onClick={() => setOpen((v) => !v)}
        >
          Marks
        </button>
        <button
          type="button"
          className={finderOn ? 'on' : ''}
          aria-pressed={finderOn}
          disabled={!canFinder}
          title={canFinder
            ? 'Finder: reaching an event (a mark, [ or ]) puts the orbit camera on it'
            : 'Finder: camera modes apply to the 3D view'}
          onClick={onToggleFinder}
        >
          Finder
        </button>
      </div>
      {open && <MarksPopup timeline={timeline} />}
    </div>
  )
}

/** The marks filter's menu: the search, then the player's and the match's kinds (with their glyphs,
 *  the legend). */
export function MarksPopup({ timeline, style }: { timeline: TimelineMarks; style?: CSSProperties }) {
  return (
        <div className="bc-marks-pop" style={style}>
          <div className="bc-marks-search-row">
            <input
              type="text"
              className="bc-marks-search"
              value={timeline.searchQuery}
              onChange={(event) => timeline.setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') event.currentTarget.blur()
              }}
              placeholder="Search events (s7, headshot, lucid kill...)"
              aria-label="Search events"
            />
            {timeline.searchActive && <span className="bc-marks-search-count">{matchCountLabel(timeline.events.length)}</span>}
          </div>
          {timeline.searchActive && (
            <div className="bc-marks-foot bc-marks-search-note">Showing search matches; clear the box for the kinds below.</div>
          )}
          <div className={timeline.searchActive ? 'bc-marks-inert' : undefined}>
            <div className="bc-marks-sec">Player</div>
            {PLAYER_MARK_ROWS.map(({ kind, label }) => (
              <label key={kind} className="bc-marks-row">
                <input type="checkbox" checked={timeline.playerOn[kind]} onChange={() => timeline.togglePlayer(kind)} />
                <i className={`bc-mark-glyph ${markGlyphClass(kind)}`} />
                <span>{label}</span>
              </label>
            ))}
            {timeline.groups.length > 0 && <div className="bc-marks-sec">Match</div>}
            {timeline.groups.map((g) => {
              const on = timeline.ledgerOn(g.kind)
              const hasTypes = g.choices.length > 1
              return (
                <div key={g.kind} className="bc-marks-item">
                  <label className="bc-marks-row">
                    <input type="checkbox" checked={on} onChange={() => timeline.toggleLedger(g.kind)} />
                    <i className={`bc-mark-glyph ${markGlyphClass(g.kind)}`} />
                    <span>{g.label}</span>
                    <span className="bc-marks-count">{g.choices[0].count}</span>
                  </label>
                  {on && hasTypes && (
                    <select
                      className="bc-marks-type"
                      value={timeline.ledgerType(g.kind)}
                      onChange={(event) => timeline.setLedgerType(g.kind, event.target.value)}
                      aria-label={`${g.label}: type`}
                      title="Narrow to one type"
                    >
                      <option value="">All</option>
                      {g.choices.slice(1).map((c) => (
                        <option key={c.key} value={c.type ?? ''}>{c.label}</option>
                      ))}
                    </select>
                  )}
                </div>
              )
            })}
          </div>
          <div className="bc-marks-foot">Marks jump to {MARK_LEAD_SECONDS} s before their event</div>
        </div>
  )
}

export function PlayerTransport(props: PlayerTransportProps) {
  const { doc, playing, speed, sound } = props
  const frame = useFrame(props.frameStore)
  const clock = formatClock(frameToMs(frame, doc))
  const total = formatClock(frameToMs(doc.frameCount - 1, doc))
  const exporting = props.exportProgress != null
  const exportPct = Math.round(props.exportProgress ?? 0)
  const renderLabel = exporting ? `Rendering ${exportPct}%` : 'Render video'
  const noEvents = props.events.length === 0
  const fullscreenLabel = props.fullscreenActive ? 'Exit fullscreen' : 'Fullscreen'
  return (
    <div ref={props.rootRef} className="bc-player-transport">
      <ScrubBar
        doc={doc}
        frame={frame}
        events={props.events}
        onScrub={props.onScrub}
        onScrubbingChange={props.onScrubbingChange}
        onPickEvent={props.onPickEvent}
      />
      <div className="bc-ctl">
        <div className="bc-ctl-side bc-ctl-left">
          <CameraGroup
            doc={doc}
            viewpoint={props.viewpoint}
            cameraMode={props.cameraMode}
            onSetCameraMode={props.onSetCameraMode}
            onSetViewpoint={props.onSetViewpoint}
            view={props.view}
            onSetView={props.onSetView}
          />
          <div className="bc-ctl-group bc-ctl-play" role="group" aria-label="Playback">
            <IconButton label="Restart" tip="Restart (R)" onClick={props.onRestart}><RestartIcon /></IconButton>
            <IconButton label="Previous event" tip="Previous event ([)" disabled={noEvents} onClick={() => props.onStepEvent(-1)}>
              <PrevEventIcon />
            </IconButton>
            <IconButton label={playing ? 'Pause' : 'Play'} tip={`${playing ? 'Pause' : 'Play'} (Space)`} className="bc-play" onClick={props.onTogglePlay}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </IconButton>
            <IconButton label="Next event" tip="Next event (])" disabled={noEvents} onClick={() => props.onStepEvent(1)}>
              <NextEventIcon />
            </IconButton>
          </div>
        </div>
        <span className="bc-time">
          {clock} <i>/</i> {total}
        </span>
        <div className="bc-ctl-side bc-ctl-right">
          {props.timeline && (
            <MarksControls
              timeline={props.timeline}
              finderOn={props.finderOn}
              onToggleFinder={props.onToggleFinder}
              canFinder={props.view === '3d'}
            />
          )}
          <div className="bc-seg bc-speed" role="group" aria-label="Speed">
            {SPEED_MULTIPLIERS.map((value) => (
              <button key={value} type="button" className={value === speed ? 'on' : ''} aria-pressed={value === speed} onClick={() => props.onSetSpeed(value)}>
                {value}×
              </button>
            ))}
          </div>
          <div className="bc-ctl-group bc-ctl-tools">
            <span className="bc-sound"><ReplaySoundControls sound={sound} locale="en" /></span>
            <IconButton label="Scoreboard" tip="Scoreboard (hold Tab)" pressed={props.scoreboardOn} onClick={props.onToggleScoreboard}>
              <ScoreboardIcon />
            </IconButton>
            <IconButton label="Settings" tip="Settings" buttonRef={props.settingsRef} onClick={props.onToggleSettings}>
              <SettingsIcon />
            </IconButton>
            {props.onToggleCamera && (
              <IconButton label="Camera script" tip="Camera script" pressed={props.cameraOpen} onClick={props.onToggleCamera}>
                <CameraScriptIcon />
              </IconButton>
            )}
            <IconButton
              label={renderLabel}
              tip={renderLabel}
              className={exporting ? 'bc-exporting' : undefined}
              style={exporting ? ({ '--bc-progress-ratio': exportPct / 100 } as CSSProperties) : undefined}
              disabled={props.exportDisabled && !exporting}
              onClick={props.onToggleExport}
            >
              <ExportIcon />
            </IconButton>
            <IconButton
              label="Export film"
              tip="Save this match as a .film file you can share"
              tipEnd
              disabled={props.exportFilmBusy}
              onClick={props.onExportFilm}
            >
              <ExportFilmIcon />
            </IconButton>
            <IconButton label={fullscreenLabel} tip={`${fullscreenLabel} (F)`} tipEnd onClick={props.onToggleFullscreen}>
              {props.fullscreenActive ? <ExitFullscreenIcon /> : <FullscreenIcon />}
            </IconButton>
          </div>
        </div>
      </div>
    </div>
  )
}
