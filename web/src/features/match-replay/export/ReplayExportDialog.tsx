// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ReplayExportDialog — THE EXPORT PANEL: the range, the sound, and what happens during.
 *
 * # WHY A PANEL, AND NOT A SIMPLE BUTTON
 *
 * Real-time recording had nothing to ask: it filmed whatever was shown to it, and stopped
 * when told to. Export, on the other hand, decides EVERYTHING up front — from which frame to
 * which frame, with or without sound — and only returns control once the file is ready. These
 * choices must therefore be made BEFORE, and only once.
 *
 * # IT IS ANCHORED TO THE BUTTON, AND THAT IS A DECISION
 *
 * The panel opens just above the button that called it, right-aligned to it: the gesture and
 * its response in the same place. It was anchored wrong until 2026-08-28 — declared
 * `absolute` with no positioned ancestor in the bar, it landed by ACCIDENT on the replay's
 * full map, five hundred lines further down, and covered the timeline. The export controls'
 * container now carries `relative`: the anchoring is written, not accidental.
 *
 * # WHAT THIS COMPONENT DOES NOT DECIDE
 *
 * None of the computation. It knows nothing of the encoder, the canvas, or the sound track:
 * it reads a state (`ReplayExport`) and calls `run`. Bounding itself is delegated —
 * `clampExportBounds` lives in `replayExportPlan.ts`, with the rest of the export's
 * arithmetic, because a bound that corrects itself inside a component is a bound that cannot
 * be tested.
 *
 * # THE RANGE OPENS ON A SHORT CLIP (2026-12-09)
 *
 * Opened from the viewer (`playheadFrame`), the range is the open camera script's shot, else
 * 5 s either side of the playhead (`clipAroundBounds`): the whole film used to be the default,
 * hours to render. The sliders span the whole film, so each bound has a 1 s nudge either side.
 *
 * # THE TWO SLIDERS CANNOT CROSS
 *
 * They are bounded to the gameplay window AND to each other: dragging the end before the
 * start pushes the start, never the other way around. An empty interval is not an error to
 * report, it is a gesture that is prevented — there is nothing to tell the user.
 *
 * # THE FILE FORMAT IS CHOSEN HERE, AND REMEMBERED (2026-09-16)
 *
 * 1080p or 720p (`exportFormats.ts`), 1080p by default. The choice is remembered in THIS
 * browser (`readExportFormat` / `persistExportFormat`, decision D4): exporting once is rare,
 * and the format is a habit tied to usage (sharing, editing), not to the match.
 *
 * # FRAMING, ON THE OTHER HAND, IS OFFERED ONLY ON A ZOOMED MAP, AND IS NOT REMEMBERED (D6)
 *
 * At 1x there is nothing to choose. Zoomed, the map can export in full (the default: a clip
 * gets shared, and the whole field should be visible) or at the screen's current framing. The
 * choice lives only for the duration of the dialog: a zoom is a moment's gesture.
 *
 * # THE 3D VIEW, WHEN THE PAGE HAS ONE LOADED
 *
 * 2D map or 3D view, and in 3D the camera, the followed player and the minimap
 * (`Export3dChoice`). The zoomed-map framing only applies to 2D.
 *
 * # DURING THE COMPUTATION, THE PANEL DOES NOT CLOSE ON ITS OWN
 *
 * It turns into a progress bar and a "Cancel" button. And if the user closes it anyway via
 * the button, it is THAT button which then carries the progress (see `PlayerTransport`): no
 * page state must lose both the way back and the means to cancel at the same time.
 */
import { useState, type ReactNode } from 'react'

import { REPLAY_TEXT, type ReplayLocale } from '../i18n/i18n'
import { Export3dChoice } from './Export3dChoice'
import { initialView3dChoice, view3dRunOptions, type View3dChoice } from './view3dChoice'
import type { Export3dOptions } from './export3dFrame'
import { useReplay3DExport } from './replay3dExportStore'
import { persistExportFormat, readExportFormat } from '../settings/replayPreferences'
import type { ReplayText } from '../i18n/i18nContract'
import { DEFAULT_EXPORT_FRAMING, EXPORT_FORMATS, type ExportFormatId, type ExportFraming } from './exportFormats'
import { clampExportBounds, clipAroundBounds, etaLabel, scriptShotBounds, type ExportBounds } from './replayExportPlan'
import type { ReplayExport, ReplayExportState } from './useReplayExport'
import type { SaveOutcome } from './replayCapture'
import { scriptClockOf, type CameraScript } from '../scene3d/cameraScript3d'
import { SCENE3D_TEXT } from '../i18n/scene3dText'
import { formatClock } from '../../../lib/replay/replayLogic'

interface Props {
  exporter: ReplayExport
  locale: ReplayLocale
  onClose: () => void
  threeDOnly?: boolean
  /** The camera script open in the page's camera panel; a script export is offered with it. */
  cameraScript?: CameraScript | null
  /**
   * The playhead's film frame, read once when the dialog opens: the range starts as a short clip
   * around it (`clipAroundBounds`), or the open script's shot. Absent, the range is the whole film.
   */
  playheadFrame?: () => number
}

/** One nudge of a bound (match ms). */
const NUDGE_MS = 1000

/** Is the export busy? The two active phases, and only those. */
export function isExportBusy(state: ReplayExportState): boolean {
  return state.phase === 'prepare' || state.phase === 'encode'
}

export function ReplayExportDialog({ exporter, locale, onClose, threeDOnly = false, cameraScript = null, playheadFrame }: Props) {
  const t = REPLAY_TEXT[locale]
  const domain = exporter.defaultBounds()
  const frameMs = exporter.frameToMs(1)
  // The range opens on the open script's shot, else a short clip around the playhead: the whole
  // film takes hours to render.
  const [bounds, setBounds] = useState<ExportBounds>(() => {
    if (playheadFrame === undefined) return domain
    const shot = cameraScript !== null ? scriptShotBounds(cameraScript, domain, frameMs) : null
    return shot ?? clipAroundBounds(playheadFrame(), domain, frameMs)
  })
  const [withSound, setWithSound] = useState(true)
  const [format, setFormat] = useState<ExportFormatId>(readExportFormat)
  const [framing, setFraming] = useState<ExportFraming>(DEFAULT_EXPORT_FRAMING)
  const [cleanFrame, setCleanFrame] = useState(false)
  const [withScript, setWithScript] = useState(false)
  const entry3d = useReplay3DExport()
  const [view3d, setView3d] = useState<View3dChoice>(() => ({ ...initialView3dChoice(entry3d), ...(threeDOnly ? { on: true } : {}) }))
  // The script checkbox is only offered for a script with keys; the export follows it when on.
  const exportScript = withScript && cameraScript !== null && cameraScript.keys.length > 0 ? cameraScript : null
  const chooseFormat = (id: ExportFormatId) => {
    setFormat(id)
    persistExportFormat(id)
  }
  const { state } = exporter

  const setStart = (v: number) => setBounds((b) => clampExportBounds({ ...b, startFrame: v }, domain))
  const setEnd = (v: number) => setBounds((b) => clampExportBounds({ ...b, endFrame: v }, domain))

  return (
    <div
      role="dialog"
      aria-label={t.exportDialogTitle}
      className={`z-20 w-[22rem] max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-card p-4 shadow-lg ${threeDOnly ? 'relative overflow-y-auto' : 'absolute bottom-full right-0 mb-2'}`}
    >
      <p className="text-sm font-semibold text-foreground">{t.exportDialogTitle}</p>
      {/* FAILURE IS SAID OUT LOUD. Without this line, an encoder failure made the bar vanish
          without a word and without a file — impossible to tell "it failed" apart from
          "nothing happened". */}
      {state.phase === 'failed' && (
        <p role="alert" className="mt-2 text-[12.5px] text-destructive">
          {t.exportFailed}
          {state.message ? ` (${state.message})` : ''}
        </p>
      )}
      {/* THE END IS SAID TOO, with the file name: the clip lands in downloads, where nothing
          ties a `replay-...mp4` back to the gesture that just happened. */}
      {state.phase === 'done' && (
        <p role="status" className="mt-2 break-all text-[12.5px] text-foreground">
          {t.exportDoneFmt(state.filename ?? '')}
          {state.mutedFallback ? <span className="block text-muted-foreground">{t.exportMutedFallback}</span> : null}
        </p>
      )}
      {/* A 3D clip encoded at 30 instead of 60 is SAID, while it encodes and once it is saved. */}
      {state.fpsFallback && (state.phase === 'encode' || state.phase === 'done') && (
        <p role="alert" className="mt-2 text-[12.5px] text-destructive">
          {t.exportFpsFallbackFmt(state.fps ?? 30)}
        </p>
      )}
      {isExportBusy(state) ? (
        <ExportProgress exporter={exporter} locale={locale} />
      ) : state.phase === 'done' ? (
        <ExportDone exporter={exporter} t={t} onClose={onClose} />
      ) : (
        <ExportForm
          t={t}
          locale={locale}
          bounds={bounds}
          domain={domain}
          exporter={exporter}
          sound={{ on: withSound, set: setWithSound }}
          format={{ id: format, set: chooseFormat }}
          framing={{ id: framing, set: setFraming }}
          view3d={
            entry3d && {
              slot: (
                <Export3dChoice
                  entry={entry3d}
                  locale={locale}
                  choice={view3d}
                  onChange={setView3d}
                  threeDOnly={threeDOnly}
                  cleanFrame={{ on: cleanFrame, set: setCleanFrame }}
                  withScript={{ on: withScript, set: setWithScript }}
                  cameraScript={cameraScript}
                />
              ),
              run: view3dRunOptions(entry3d, view3d),
            }
          }
          cleanFrame={cleanFrame}
          withScript={exportScript !== null}
          cameraScript={exportScript}
          onBound={{ start: setStart, end: setEnd }}
          onClose={onClose}
        />
      )}
    </div>
  )
}

/**
 * The form: the two bounds, the format, the sound, and the two actions.
 *
 * THE FORMAT DOES NOT NEED TO BE DISABLED DURING EXPORT: this form is not rendered at all
 * during `prepare`/`encode` (see `isExportBusy`), so the choice cannot change under a
 * computation already in progress.
 */
function ExportForm({
  t, locale, bounds, domain, exporter, sound, format, framing, view3d, cleanFrame, withScript, cameraScript, onBound, onClose,
}: {
  t: ReplayText
  locale: ReplayLocale
  bounds: ExportBounds
  domain: ExportBounds
  exporter: ReplayExport
  sound: { on: boolean; set: (v: boolean) => void }
  format: { id: ExportFormatId; set: (id: ExportFormatId) => void }
  framing: { id: ExportFraming; set: (id: ExportFraming) => void }
  /** The 2D / 3D choice (`Export3dChoice`) and its options; `null` with no 3D map loaded. */
  view3d: { slot: ReactNode; run: Export3dOptions | null } | null
  /** The clean-frame checkbox state (3D options); only reaches the run in a 3D export. */
  cleanFrame: boolean
  /** A camera script is exported: the script, not the sliders, decides the range. */
  withScript: boolean
  cameraScript: CameraScript | null
  onBound: { start: (v: number) => void; end: (v: number) => void }
  onClose: () => void
}) {
  const run3d = view3d?.run ?? null
  // A speed-changed script exports silent (useReplayExport skips the mix): the checkbox must
  // not read as ON for a choice the export will not honor.
  const silentScript =
    withScript &&
    cameraScript !== null &&
    cameraScript.clock !== undefined &&
    cameraScript.clock.rates.some((r) => r.rate !== 1)
  return (
    <>
      {withScript && cameraScript ? (
        // The script decides the range: the sliders are out of play, and its length is shown.
        <p className="mt-3 text-[11.5px] text-muted-foreground">
          {SCENE3D_TEXT[locale].exportCameraScriptLengthFmt(
            formatClock(scriptClockOf(cameraScript).lengthMs - scriptClockOf(cameraScript).startMs),
          )}
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          <BoundSlider
            label={t.exportFrom}
            value={bounds.startFrame}
            domain={domain}
            clock={exporter.clockOf(bounds.startFrame)}
            nudgeFrames={nudgeFrames(exporter)}
            onChange={onBound.start}
          />
          <BoundSlider
            label={t.exportTo}
            value={bounds.endFrame}
            domain={domain}
            clock={exporter.clockOf(bounds.endFrame)}
            nudgeFrames={nudgeFrames(exporter)}
            onChange={onBound.end}
          />
        </div>
      )}
      {view3d?.slot}
      <FormatChoice t={t} format={format} />
      {/* Framing belongs to the 2D map: in 3D, the camera serves that role instead. */}
      {exporter.zoomLevel > 1 && !run3d && <FramingChoice t={t} framing={framing} zoomLevel={exporter.zoomLevel} />}
      <div className="mt-3 flex items-center gap-2 text-[12.5px] text-foreground">
        <label className={`flex items-center gap-2 ${silentScript ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            checked={sound.on}
            disabled={silentScript}
            onChange={(e) => sound.set(e.currentTarget.checked)}
            className="size-3.5 accent-primary"
          />
          {t.exportWithSound}
        </label>
        {silentScript && <span className="text-[11.5px] text-muted-foreground">Silent: the script changes the film's speed.</span>}
      </div>
      {!withScript && (
        <p className="mt-2 text-[11.5px] text-muted-foreground">
          {t.exportLengthFmt(exporter.lengthClock(bounds))}
        </p>
      )}
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-8 cursor-pointer rounded-full px-3 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          {t.exportClose}
        </button>
        <button
          type="button"
          onClick={() =>
            void exporter.run(bounds, {
              sound: sound.on,
              format: format.id,
              framing: framing.id,
              view3d: run3d,
              clean: run3d !== null && cleanFrame,
              script: withScript ? cameraScript : null,
            })
          }
          className="h-8 cursor-pointer rounded-full bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {t.exportStart}
        </button>
      </div>
    </>
  )
}

/** The format choice: one option per catalog format, with its dimensions. */
function FormatChoice({
  t,
  format,
}: {
  t: ReplayText
  format: { id: ExportFormatId; set: (id: ExportFormatId) => void }
}) {
  return (
    <div role="radiogroup" aria-label={t.exportFormat} className="mt-3 flex items-start gap-3 text-[12.5px] text-foreground">
      <span className="w-12 shrink-0 text-muted-foreground">{t.exportFormat}</span>
      <div className="flex flex-col gap-1">
        {EXPORT_FORMATS.map((f) => (
          <label key={f.id} className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="replay-export-format"
              value={f.id}
              checked={format.id === f.id}
              onChange={() => format.set(f.id)}
              className="size-3.5 cursor-pointer accent-primary"
            />
            <span className="font-mono tabular-nums">{t.exportFormatOptionFmt(f.id, f.width, f.height)}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

/** The framing choice, on a zoomed map only (see the header). */
function FramingChoice({
  t,
  framing,
  zoomLevel,
}: {
  t: ReplayText
  framing: { id: ExportFraming; set: (id: ExportFraming) => void }
  zoomLevel: number
}) {
  const options: { id: ExportFraming; label: string }[] = [
    { id: 'whole', label: t.exportFramingWhole },
    { id: 'current', label: t.exportFramingCurrentFmt(zoomLevel) },
  ]
  return (
    <div role="radiogroup" aria-label={t.exportFraming} className="mt-3 flex items-start gap-3 text-[12.5px] text-foreground">
      <span className="w-12 shrink-0 text-muted-foreground">{t.exportFraming}</span>
      <div className="flex flex-col gap-1">
        {options.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="replay-export-framing"
              value={o.id}
              checked={framing.id === o.id}
              onChange={() => framing.set(o.id)}
              className="size-3.5 cursor-pointer accent-primary"
            />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  )
}

/** NUDGE_MS in film frames; 0 without a time scale (the nudge buttons then do nothing). */
function nudgeFrames(exporter: ReplayExport): number {
  const frameMs = exporter.frameToMs(1)
  return frameMs > 0 ? NUDGE_MS / frameMs : 0
}

const NUDGE_BUTTON =
  'h-6 shrink-0 cursor-pointer rounded-full px-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground'

/**
 * A bound slider, with its match clock on the right and a 1 s nudge either side: the slider
 * spans the whole film (seconds per pixel), so the nudges set a bound to the second.
 */
function BoundSlider({
  label,
  value,
  domain,
  clock,
  nudgeFrames,
  onChange,
}: {
  label: string
  value: number
  domain: ExportBounds
  clock: string
  nudgeFrames: number
  onChange: (v: number) => void
}) {
  return (
    <div className="flex items-center gap-1.5 text-[12.5px] text-foreground">
      <span className="w-10 shrink-0 text-muted-foreground">{label}</span>
      <button type="button" aria-label={`${label} 1 s earlier`} onClick={() => onChange(value - nudgeFrames)} className={NUDGE_BUTTON}>
        -1s
      </button>
      <input
        type="range"
        min={domain.startFrame}
        max={domain.endFrame}
        step="any"
        value={value}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        aria-label={label}
        className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary"
      />
      <button type="button" aria-label={`${label} 1 s later`} onClick={() => onChange(value + nudgeFrames)} className={NUDGE_BUTTON}>
        +1s
      </button>
      <span className="w-11 shrink-0 text-right font-mono tabular-nums text-muted-foreground">{clock}</span>
    </div>
  )
}

/**
 * The progress bar, and the ONLY action available during the computation.
 *
 * TWO PHASES THAT DO NOT SAY THE SAME THING. During `prepare` — fonts, logo, sound decoding,
 * offline mixing, track encoding — no frame count means anything, nothing is encoded yet: the
 * bar is INDETERMINATE and the text says what is being done. This is the phase that used to
 * show "Frame 0 / 18000" without moving for several seconds, which is exactly the moment one
 * wonders whether it has crashed. During `encode`, the count and the estimate become real.
 *
 * The bar is a simple variable-width block: a `<progress>` tag styles differently in every
 * browser, and the export does not need yet another component.
 */
function ExportProgress({ exporter, locale }: { exporter: ReplayExport; locale: ReplayLocale }) {
  const t = REPLAY_TEXT[locale]
  const { phase, done, total, pct, etaMs, prepareStep } = exporter.state
  // The preparation is INDETERMINATE until a sound step reports its share; then the bar moves.
  const step = phase === 'prepare' ? prepareStep : undefined
  const preparing = phase === 'prepare' && !step
  const shownPct = step ? step.pct : pct
  const eta = etaLabel(etaMs)
  return (
    <div className="mt-3">
      <div
        role="progressbar"
        aria-valuenow={preparing ? undefined : Math.round(shownPct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t.exportDialogTitle}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`h-full rounded-full bg-primary ${preparing ? 'animate-pulse' : 'transition-[width]'}`}
          style={{ width: preparing ? '100%' : `${shownPct}%` }}
        />
      </div>
      <p className="mt-2 text-[11.5px] text-muted-foreground">
        {preparing ? (
          t.exportPreparing
        ) : step ? (
          <span className="font-mono tabular-nums">
            {step.stage === 'mix' ? t.exportMixingFmt(step.pct) : t.exportSoundEncodingFmt(step.pct)}
          </span>
        ) : (
          <>
            <span className="font-mono tabular-nums">{t.exportProgressFmt(done, total)}</span>
            {eta ? <span> — {t.exportEtaFmt(eta)}</span> : null}
          </>
        )}
      </p>
      {/* WHAT THE USER SEES MOVING BEHIND THE PANEL, which would otherwise worry them. This
          text used to live in the FORM until 2026-08-28: its key is nonetheless called
          `exportRunningHint`, and it precisely did not show during the computation. */}
      <p className="mt-1 text-[11.5px] text-muted-foreground">{t.exportRunningHint}</p>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={exporter.cancel}
          className="h-8 cursor-pointer rounded-full bg-secondary px-4 text-[12.5px] font-medium text-secondary-foreground transition-colors hover:bg-secondary/80"
        >
          {t.exportCancel}
        </button>
      </div>
    </div>
  )
}

/**
 * The `done` phase: the clip is ready, the dialog stays open, and the delivery waits for a
 * click.
 *
 * WHY THE CLICK, AND NOT THE CODE. Minutes after the export click, a download triggered by
 * code no longer has a user gesture behind it: Chrome blocks a site's second unrequested
 * file ("Needs permission to download"), and the video is precisely the second one. The
 * "Save video" button therefore carries the click — it is the user who delivers the file,
 * not the code throwing it at them.
 *
 * Closing WITHOUT saving releases the clip (`discardDone`): the object URL is revoked, the
 * state falls back to idle, and nothing keeps the blob in memory. Saving, on the other hand,
 * does not close: the user can still re-read the name, or ask for another one.
 */
function ExportDone({ exporter, t, onClose }: { exporter: ReplayExport; t: ReplayText; onClose: () => void }) {
  // Once saved, the dialog says where: the file the user picked in Save As, or the downloads
  // folder when the browser has no save dialog. A write that fails says so, and the button
  // stays to try again.
  const [saved, setSaved] = useState<SaveOutcome>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  return (
    <div className="mt-3">
      {saved && (
        <p role="status" className="mb-2 break-all text-[12.5px] text-foreground">
          {saved.where === 'picked' ? t.exportSavedAsFmt(saved.name) : t.exportSavedFmt(saved.name)}
        </p>
      )}
      {saveFailed && (
        <p role="alert" className="mb-2 text-[12.5px] text-destructive">
          {t.exportSaveFailed}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            exporter.discardDone()
            onClose()
          }}
          className="h-8 cursor-pointer rounded-full px-3 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          {t.exportClose}
        </button>
        <button
          type="button"
          onClick={() => {
            setSaveFailed(false)
            exporter.saveDone().then(
              (outcome) => {
                if (outcome) setSaved(outcome)
              },
              (err: unknown) => {
                console.warn('[replay-export] save failed', err)
                setSaveFailed(true)
              },
            )
          }}
          className="h-8 cursor-pointer rounded-full bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {t.exportSaveVideo}
        </button>
      </div>
    </div>
  )
}
