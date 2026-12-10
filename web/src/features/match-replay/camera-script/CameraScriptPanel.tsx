// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * CameraScriptPanel — the camera panel (docs/design/camera-scripts.md, unit 4b-2): a pure view
 * over the `CameraScriptEditor` (unit 4b-1) that edits a match's camera scripts. It is placed in
 * the player's right-hand panel slot, so it never covers the camera view selector; like the
 * settings drawer it carries `data-replay-escape-layer` and closes on Escape and its close button,
 * but, unlike that drawer, it does NOT close on a click outside — the user flies the free camera
 * with the mouse while it is open. Pressing `c` (outside an editable target, while a key can be
 * captured) adds a key from the current camera.
 */
import { useEffect, useRef, useState } from 'react'

import { formatShotRange, keySummary, shotRange } from './cameraScriptModel'
import type { CameraScriptEditor } from './useCameraScriptEditor'
import type { BlockedMove } from './pathCheck'
import type { CameraPov, Ease, PovMode } from '../scene3d/cameraScript3d'
import type { PoseSummary } from './cameraScriptApi'
import { isEditableTarget } from '../../../lib/dom/editableTarget'

const PANEL_WIDTH = 360
const EASES: readonly Ease[] = ['smooth', 'linear', 'in', 'out', 'cut']

/** The gameplay idle clips that play with the game not installed (id, label). */
const GAMEPLAY_CLIPS: readonly (readonly [string, string])[] = [
  ['combat:rifle:idle', 'Rifle idle'],
  ['combat:pistol:idle', 'Pistol idle'],
  ['combat:sword:idle', 'Sword idle'],
  ['combat:hammer:idle', 'Hammer idle'],
  ['crouch:rifle:idle', 'Crouch idle'],
]

/** The pose catalog's kinds, in the clip select's order (kind, group label). */
const POSE_KINDS: readonly (readonly [PoseSummary['kind'], string])[] = [
  ['emote', 'Emotes'],
  ['stance', 'Stances'],
  ['idle', 'Idles'],
]

/** A script time in ms as m:ss.mmm. */
function formatScriptMs(ms: number): string {
  const total = Math.max(0, Math.round(ms))
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const millis = total % 1000
  const ss = seconds < 10 ? `0${seconds}` : `${seconds}`
  const mm = millis < 100 ? `0${millis}` : millis < 10 ? `00${millis}` : `${millis}`
  return `${minutes}:${ss}.${mm}`
}

/** Read a number field: empty is `undefined` (the viewer's FOV / no roll); non-numeric text is
 * ignored, so the model — not the view — rejects what it rejects. */
function readNumberField(raw: string): number | undefined | null {
  if (raw === '') return undefined
  const value = Number(raw)
  return Number.isNaN(value) ? null : value
}

const BTN =
  'rounded border border-border bg-muted px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-muted/80 disabled:cursor-not-allowed disabled:opacity-50'
/** The panel's one main action at a time (Play, or Shot from event on the empty panel): the app's primary tokens. */
const BTN_PRIMARY =
  'rounded border border-primary bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50'
const SELECT = 'rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground'
const INPUT = 'rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground'
// The number inputs are NARROW on purpose: they hold at most a few digits plus a sign, and a
// full-width input is what pushed the key and hold rows past the panel's edge.
const NUM_INPUT = 'w-14 rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-foreground'
const NUM_LABEL = 'shrink-0 text-xs text-muted-foreground'

interface CameraScriptPanelProps {
  editor: CameraScriptEditor
  players: { xuid: string; name: string }[]
  nameOfXuid: (xuid: string) => string
  onClose: () => void
  /** The player the operator follows right now: the default for "Add 1st/3rd person". */
  followedXuid?: string | null
}

export function CameraScriptPanel({ editor, players, nameOfXuid, onClose, followedXuid }: CameraScriptPanelProps) {
  const [newName, setNewName] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [povPlayer, setPovPlayer] = useState<string>(followedXuid ?? players[0]?.xuid ?? '')
  const panelRef = useRef<HTMLDivElement>(null)

  // The window listeners read the latest values through refs so they bind once, not per render.
  const addKeyRef = useRef(editor.addKey)
  addKeyRef.current = editor.addKey
  const canCaptureRef = useRef(editor.canCapture)
  canCaptureRef.current = editor.canCapture
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const refreshRef = useRef(editor.refresh)
  refreshRef.current = editor.refresh

  useEffect(() => {
    // Refresh on open: a script written by another tool must show up without a page reload.
    refreshRef.current()
    panelRef.current?.focus({ preventScroll: true })
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onCloseRef.current()
        return
      }
      if (event.key !== 'c' && event.key !== 'C') return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditableTarget(event.target)) return
      if (!canCaptureRef.current) return
      event.preventDefault()
      addKeyRef.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function onPosition(value: string): void {
    if (value === 'world') {
      editor.setPosAnchor({ kind: 'world' })
      return
    }
    const relative = editor.posAnchor.kind === 'player' ? editor.posAnchor.relative : 'world'
    editor.setPosAnchor({ kind: 'player', xuid: value, relative })
  }

  function onLook(value: string): void {
    if (value === 'orbit') {
      editor.setLookAnchor({ kind: 'orbit' })
      return
    }
    editor.setLookAnchor({ kind: 'player', xuid: value })
  }

  function onHeading(checked: boolean): void {
    const pos = editor.posAnchor
    if (pos.kind !== 'player') return
    editor.setPosAnchor({ kind: 'player', xuid: pos.xuid, relative: checked ? 'heading' : 'world' })
  }

  const script = editor.script
  const holds = script?.holds ?? []
  const heldXuids = new Set(holds.map((h) => h.xuid))
  const addHeldPlayers = players.filter((p) => !heldXuids.has(p.xuid))
  const canPlay = script !== null && (script.keys.length > 0 || (script.povs?.length ?? 0) > 0)
  const canStop = editor.previewing || editor.scriptPlaying
  const range = script !== null ? shotRange(script) : null
  const canSave = script !== null && editor.dirty
  // The advanced sections (player segments, holds), shown under Advanced.
  const advancedSections = script === null ? null : (
    <>
      {script !== null && (
        <section className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">Player segments</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              className={SELECT}
              aria-label="Player segment player"
              value={povPlayer}
              onChange={(e) => setPovPlayer(e.target.value)}
            >
              {players.map((p) => (
                <option key={p.xuid} value={p.xuid}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={BTN}
              disabled={povPlayer === ''}
              onClick={() => editor.requestAddPov(povPlayer, 'fp')}
            >
              Add 1st person
            </button>
            <button
              type="button"
              className={BTN}
              disabled={povPlayer === ''}
              onClick={() => editor.requestAddPov(povPlayer, 'tp')}
            >
              Add 3rd person
            </button>
          </div>
          {editor.pendingPov !== null && (
            <div className="space-y-1 rounded border border-border p-1.5">
              <p className="text-xs text-foreground">
                {editor.pendingPov.count} key{editor.pendingPov.count === 1 ? '' : 's'} inside: move them out or drop them?
              </p>
              <div className="flex items-center gap-1.5">
                <button type="button" className={BTN} onClick={() => editor.resolvePendingPov('move')}>
                  Move them out
                </button>
                <button type="button" className={BTN} onClick={() => editor.resolvePendingPov('drop')}>
                  Drop them
                </button>
                <button type="button" className={BTN} onClick={() => editor.resolvePendingPov('cancel')}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {script.povs !== undefined && script.povs.length > 0
            ? script.povs.map((pov, i) => (
                <PovRow
                  key={i}
                  index={i}
                  pov={pov}
                  players={players}
                  nameOfXuid={nameOfXuid}
                  onRetimeFrom={() => editor.retimePov(i, 'from', editor.playheadMs())}
                  onRetimeTo={() => editor.retimePov(i, 'to', editor.playheadMs())}
                  onMode={(mode) => editor.setPovMode(i, mode)}
                  onPlayer={(xuid) => editor.setPovPlayer(i, xuid)}
                  onDelete={() => editor.removePov(i)}
                />
              ))
            : <p className="text-xs text-muted-foreground">No player segments</p>}
        </section>
      )}

      {script !== null && (
        <section className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">Hold</h3>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-foreground">Add hold</span>
            <select
              className={SELECT}
              aria-label="Add hold player"
              value=""
              disabled={addHeldPlayers.length === 0}
              onChange={(e) => {
                const xuid = e.target.value
                if (xuid !== '') editor.addHold(xuid)
              }}
            >
              <option value="" disabled>
                {addHeldPlayers.length === 0 ? 'All players are held' : 'Choose a player'}
              </option>
              {addHeldPlayers.map((p) => (
                <option key={p.xuid} value={p.xuid}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          {holds.map((hold, i) => (
            <HoldRow
              key={hold.xuid}
              index={i}
              name={nameOfXuid(hold.xuid)}
              at={hold.at}
              clip={hold.clip}
              loop={hold.loop}
              weapon={hold.weapon}
              blendMs={hold.blendMs}
              turnMs={hold.turnMs}
              pitch={hold.pitch}
              heading={hold.heading}
              until={hold.until}
              poses={editor.poses}
              frozen={editor.frozen(i)}
              onClip={(clip) => editor.updateHold(i, { clip })}
              onLoop={(loop) => editor.updateHold(i, { loop })}
              onWeapon={(weapon) => editor.updateHold(i, { weapon })}
              onBlendMs={(blendMs) => editor.updateHold(i, { blendMs })}
              onTurnMs={(turnMs) => editor.updateHold(i, { turnMs })}
              onPitch={(pitch) => editor.updateHold(i, { pitch })}
              onHeading={(heading) => editor.updateHold(i, { heading })}
              onUntil={(until) => editor.updateHold(i, { until })}
              onHoldHere={() => editor.holdHere(i)}
              onFaceCamera={() => editor.faceCamera(i)}
              onFreeze={(frozen) => editor.setFreeze(i, frozen)}
              onRemove={() => editor.removeHold(i)}
            />
          ))}
        </section>
      )}

    </>
  )
  const status = editor.scriptPlaying
    ? 'Playing'
    : editor.previewing
      ? `Previewing at ${formatScriptMs(editor.cursorMs)} (Stop to fly the camera)`
      : null
  const keyCount = script?.keys.length ?? 0
  // Advanced (pace, player segments, holds, the orbit's event shot) is folded away; a script
  // that already uses any of it opens with it shown.
  const usesAdvanced =
    script !== null && ((script.povs?.length ?? 0) > 0 || holds.length > 0 || script.clock !== undefined || editor.pendingPov !== null)
  const advancedShown = advancedOpen || usesAdvanced

  const newScriptRow = (
    <div className="flex items-center gap-1.5">
      <input
        className={`${INPUT} min-w-0 flex-1`}
        aria-label="New script name"
        placeholder={editor.suggestedName()}
        value={newName}
        onChange={(e) => setNewName(e.target.value)}
      />
      <button
        type="button"
        className={BTN}
        onClick={() => {
          // A refused name stays in the field, with the reason below, to be fixed in place.
          if (editor.create(newName)) setNewName('')
        }}
      >
        New
      </button>
    </div>
  )

  const scriptPicker = (
    <select
      className={`${SELECT} min-w-0 flex-1`}
      aria-label="Script"
      value={script ? (editor.scriptSaved ? script.name : '__unsaved__') : ''}
      onChange={(e) => void editor.open(e.target.value)}
    >
      <option value="" disabled>
        {editor.scripts.length > 0 ? 'Open a saved script' : 'No saved scripts'}
      </option>
      {script && !editor.scriptSaved && <option value="__unsaved__" disabled>{script.name} (unsaved)</option>}
      {editor.scripts.map((s) => (
        <option key={s.name} value={s.name}>
          {s.name}
        </option>
      ))}
    </select>
  )

  const shotFromEventButton = (primary: boolean) => (
    <button
      type="button"
      className={primary ? BTN_PRIMARY : BTN}
      disabled={!editor.canShotFromEvent}
      title="The kill or medal nearest the playhead, as a ready 6 s shot around the player"
      onClick={() => void editor.shotFromEvent()}
    >
      Shot from event
    </button>
  )

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="region"
      data-replay-escape-layer=""
      aria-label="Camera script"
      style={{ width: PANEL_WIDTH }}
      className="flex flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-card px-3 py-3 text-sm text-foreground shadow-xl outline-none"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Camera script</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close camera script"
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          ×
        </button>
      </div>

      {script === null ? (
        // EMPTY STATE: one clear first action, then the slower ways in.
        <section className="space-y-2" aria-label="Start a shot">
          <p className="text-xs text-muted-foreground">
            Put the playhead near a kill or a medal and make a short shot around it in one click.
          </p>
          {shotFromEventButton(true)}
          <p className="pt-1 text-xs text-muted-foreground">
            Or build one by hand: name it, fly the free camera, and press C at each moment you want a key.
          </p>
          {newScriptRow}
          {editor.scripts.length > 0 && <div className="flex">{scriptPicker}</div>}
        </section>
      ) : (
        <>
          {/* THE SHOT: which script, its range, and the transport. */}
          <section className="space-y-1.5" aria-label="Shot">
            <div className="flex flex-wrap items-center gap-1.5">
              {scriptPicker}
              <button
                type="button"
                className={BTN}
                title={`Start another script, named ${editor.suggestedName()}`}
                onClick={() => editor.create('')}
              >
                New
              </button>
              <button type="button" className={BTN} disabled={!canSave} onClick={() => void editor.save()}>
                Save{editor.dirty ? ' ·' : ''}
              </button>
              <button type="button" className={BTN} onClick={() => void editor.remove()}>
                {editor.confirmingDelete ? 'Confirm delete' : 'Delete'}
              </button>
              {editor.confirmingDelete && (
                <button type="button" className={BTN} onClick={editor.cancelDelete}>
                  Cancel
                </button>
              )}
            </div>
            <p className="text-xs text-foreground tabular-nums">
              {range !== null ? formatShotRange(range) : 'No keys yet'}
              {keyCount > 0 && <span className="text-muted-foreground">{` · ${keyCount} key${keyCount === 1 ? '' : 's'}`}</span>}
            </p>
            <div className="flex items-center gap-1.5">
              <button type="button" className={BTN_PRIMARY} disabled={!canPlay} onClick={editor.play}>
                Play
              </button>
              <button type="button" className={BTN} disabled={!canStop} onClick={editor.stop}>
                Stop
              </button>
              {shotFromEventButton(false)}
            </div>
            {status !== null && <p className="text-xs text-muted-foreground">{status}</p>}
          </section>

          {/* CAPTURE: what the next key is pinned to, and the key itself. */}
          <section className="space-y-1.5" aria-label="Capture">
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
              <span className={NUM_LABEL}>Position</span>
              <select
                className={SELECT}
                aria-label="Position"
                value={editor.posAnchor.kind === 'player' ? editor.posAnchor.xuid : 'world'}
                onChange={(e) => onPosition(e.target.value)}
              >
                <option value="world">World</option>
                {players.map((p) => (
                  <option key={p.xuid} value={p.xuid}>
                    Follow {p.name}
                  </option>
                ))}
              </select>
              {editor.posAnchor.kind === 'player' && (
                <>
                  <span />
                  <label className="flex items-center gap-1.5 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={editor.posAnchor.relative === 'heading'}
                      onChange={(e) => onHeading(e.target.checked)}
                    />
                    Turns with heading
                  </label>
                </>
              )}
              <span className={NUM_LABEL}>Look</span>
              <select
                className={SELECT}
                aria-label="Look"
                value={editor.lookAnchor.kind === 'player' ? editor.lookAnchor.xuid : 'orbit'}
                onChange={(e) => onLook(e.target.value)}
              >
                <option value="orbit">Orbit point</option>
                {players.map((p) => (
                  <option key={p.xuid} value={p.xuid}>
                    {p.name}
                  </option>
                ))}
              </select>
              <span className={NUM_LABEL}>Lens</span>
              <select
                className={SELECT}
                aria-label="Field of view"
                value={editor.fovMode}
                onChange={(e) => editor.setFovMode(e.target.value === 'capture' ? 'capture' : 'base')}
              >
                <option value="base">Viewer FOV</option>
                <option value="capture">Capture FOV</option>
              </select>
            </div>
            <button
              type="button"
              className={BTN}
              disabled={!editor.canCapture}
              title={editor.canCapture ? undefined : 'Switch the camera to Free or Orbit to capture a key'}
              onClick={editor.addKey}
            >
              Add key (C)
            </button>
          </section>

          {/* KEYS: one compact row each. */}
          <section className="space-y-1" aria-label="Keys">
            <h3 className="text-xs font-medium text-muted-foreground">Keys</h3>
            {keyCount > 0
              ? script.keys.map((key, i) => (
                  <KeyRow
                    key={i}
                    index={i}
                    t={key.t}
                    summary={keySummary(key, nameOfXuid)}
                    ease={key.ease ?? 'smooth'}
                    fov={key.fov}
                    roll={key.roll}
                    canCapture={editor.canCapture}
                    blocked={editor.blocked[i] ?? null}
                    onEase={(ease) => editor.updateKey(i, { ease })}
                    onFov={(fov) => editor.updateKey(i, { fov })}
                    onRoll={(roll) => editor.updateKey(i, { roll })}
                    onGoTo={() => editor.goToKey(i)}
                    onSetFromCamera={() => editor.setKeyFromCamera(i)}
                    onDelete={() => editor.deleteKey(i)}
                  />
                ))
              : <p className="text-xs text-muted-foreground">No keys: fly the free camera and press C, or use Shot from event.</p>}
          </section>

          {/* ADVANCED: folded away until asked for (or already in use). */}
          <section className="space-y-2 border-t border-border pt-2">
            <button
              type="button"
              aria-expanded={advancedShown}
              className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default"
              disabled={usesAdvanced}
              onClick={() => setAdvancedOpen((open) => !open)}
            >
              <span>Advanced</span>
              <span aria-hidden="true">{advancedShown ? '−' : '+'}</span>
            </button>
            {advancedShown && (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    className={SELECT}
                    aria-label="Pace"
                    title="Even: one speed over the whole move, easing at its ends. Key times: each key is reached at its own time."
                    value={script.pace ?? 'keys'}
                    onChange={(e) => editor.setPace(e.target.value === 'even' ? 'even' : 'keys')}
                  >
                    <option value="even">Even pace</option>
                    <option value="keys">Pace by key times</option>
                  </select>
                  <button
                    type="button"
                    className={BTN}
                    disabled={!editor.canEventShot}
                    title={
                      editor.canEventShot
                        ? 'Writes a sweep around the framed event: from 1.5 s before it to 1.5 s after, from this side and distance, as its own shot'
                        : 'Frame an event first (event finder, Frame on): the camera must be on Orbit'
                    }
                    onClick={editor.addEventShot}
                  >
                    Event shot
                  </button>
                </div>
                {script.clock !== undefined && (
                  <p className="text-xs text-muted-foreground">Clock: {script.clock.rates.length} rate entries</p>
                )}
                {advancedSections}
              </>
            )}
          </section>
        </>
      )}

      {editor.error !== null && <p className="text-xs text-destructive">{editor.error}</p>}
      {editor.notice !== null && <p className="text-xs text-muted-foreground">{editor.notice}</p>}
    </div>
  )
}

interface KeyRowProps {
  index: number
  t: number
  summary: string
  ease: Ease
  fov?: number
  roll?: number
  canCapture: boolean
  /** The move after this key passes through or behind the map here (`pathCheck`), else null. */
  blocked?: BlockedMove | null
  onEase: (ease: Ease) => void
  onFov: (fov: number | undefined) => void
  onRoll: (roll: number | undefined) => void
  onGoTo: () => void
  onSetFromCamera: () => void
  onDelete: () => void
}

function KeyRow({ index, t, summary, ease, fov, roll, canCapture, blocked, onEase, onFov, onRoll, onGoTo, onSetFromCamera, onDelete }: KeyRowProps) {
  const label = `Key ${index + 1}`
  // Compact: the key's number, time and anchors with Go to on one line; its ease, lens and the
  // rarer edits on the second.
  return (
    <div role="group" aria-label={label} className="space-y-1 rounded border border-border px-1.5 py-1">
      <div className="flex items-center gap-1.5">
        <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
        <span className="shrink-0 text-xs tabular-nums text-foreground">{formatScriptMs(t)}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={summary}>{summary}</span>
        <button type="button" className={BTN} aria-label={`${label} go to`} onClick={onGoTo}>
          Go to
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-5">
        <select
          className={SELECT}
          aria-label={`${label} ease`}
          value={ease}
          onChange={(e) => onEase(e.target.value as Ease)}
        >
          {EASES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <span className={NUM_LABEL}>FOV</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} fov`}
          value={fov === undefined ? '' : String(fov)}
          onChange={(e) => {
            const value = readNumberField(e.target.value)
            if (value !== null) onFov(value)
          }}
        />
        <span className={NUM_LABEL}>Roll</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} roll`}
          value={roll === undefined ? '' : String(roll)}
          onChange={(e) => {
            const value = readNumberField(e.target.value)
            if (value !== null) onRoll(value)
          }}
        />
        <button
          type="button"
          className={BTN}
          aria-label={`${label} set from camera`}
          title="Recapture this key from the camera, keeping its ease, FOV and roll"
          disabled={!canCapture}
          onClick={onSetFromCamera}
        >
          Set
        </button>
        <button type="button" className={BTN} aria-label={`${label} delete`} title="Delete this key" onClick={onDelete}>
          ×
        </button>
      </div>
      {blocked && (
        <p className="pl-5 text-xs text-destructive" title="The map is between the camera and what it looks at: move or add a key there, or set a cutaway">
          Through the map from {formatScriptMs(blocked.fromMs)} to {formatScriptMs(blocked.toMs)}
        </p>
      )}
    </div>
  )
}

interface PovRowProps {
  index: number
  pov: CameraPov
  players: { xuid: string; name: string }[]
  nameOfXuid: (xuid: string) => string
  onRetimeFrom: () => void
  onRetimeTo: () => void
  onMode: (mode: PovMode) => void
  onPlayer: (xuid: string) => void
  onDelete: () => void
}

function PovRow({ index, pov, players, nameOfXuid, onRetimeFrom, onRetimeTo, onMode, onPlayer, onDelete }: PovRowProps) {
  const label = `Player segment ${index + 1}`
  return (
    <div role="group" aria-label={label} className="space-y-1 rounded border border-border p-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-foreground">{nameOfXuid(pov.xuid)}</span>
        <button type="button" className={BTN} aria-label={`${label} delete`} onClick={onDelete}>
          Delete
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          className={SELECT}
          aria-label={`${label} mode`}
          value={pov.mode}
          onChange={(e) => onMode(e.target.value as PovMode)}
        >
          <option value="fp">1st person</option>
          <option value="tp">3rd person</option>
        </select>
        <select
          className={SELECT}
          aria-label={`${label} player`}
          value={pov.xuid}
          onChange={(e) => onPlayer(e.target.value)}
        >
          {players.map((p) => (
            <option key={p.xuid} value={p.xuid}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">From {formatScriptMs(pov.from)}</span>
        <button type="button" className={BTN} aria-label={`${label} set from to playhead`} onClick={onRetimeFrom}>
          Set to playhead
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">To {formatScriptMs(pov.to)}</span>
        <button type="button" className={BTN} aria-label={`${label} set to to playhead`} onClick={onRetimeTo}>
          Set to playhead
        </button>
      </div>
    </div>
  )
}

interface HoldRowProps {
  index: number
  name: string
  at: number
  clip: string
  loop: boolean
  weapon: 'keep' | 'hide'
  blendMs: number
  turnMs: number
  pitch: number
  heading: number | null
  until: number | null
  poses: PoseSummary[]
  frozen: boolean
  onClip: (clip: string) => void
  onLoop: (loop: boolean) => void
  onWeapon: (weapon: 'keep' | 'hide') => void
  onBlendMs: (blendMs: number | undefined) => void
  onTurnMs: (turnMs: number | undefined) => void
  onPitch: (pitch: number | undefined) => void
  onHeading: (heading: number | null) => void
  onUntil: (until: number | null) => void
  onHoldHere: () => void
  onFaceCamera: () => void
  onFreeze: (frozen: boolean) => void
  onRemove: () => void
}

function HoldRow({
  index,
  name,
  at,
  clip,
  loop,
  weapon,
  blendMs,
  turnMs,
  pitch,
  heading,
  until,
  poses,
  frozen,
  onClip,
  onLoop,
  onWeapon,
  onBlendMs,
  onTurnMs,
  onPitch,
  onHeading,
  onUntil,
  onHoldHere,
  onFaceCamera,
  onFreeze,
  onRemove,
}: HoldRowProps) {
  const label = `Hold ${index + 1}`
  // A clip outside the lists (a hand-edited name) keeps its own option so the select stays honest.
  const clipKnown =
    GAMEPLAY_CLIPS.some(([id]) => id === clip) || poses.some((p) => p.id === clip)

  function onOptionalNumber(raw: string, set: (value: number | null) => void): void {
    const value = readNumberField(raw)
    if (value === undefined) set(null) // empty: keep the film's value / stay held
    else if (value !== null) set(value) // non-numeric text is ignored, as in the key rows
  }

  return (
    <div role="group" aria-label={label} className="space-y-1 rounded border border-border p-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-foreground">{name}</span>
        <button type="button" className={BTN} aria-label={`${label} remove`} onClick={onRemove}>
          Remove
        </button>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">At {formatScriptMs(at)}</span>
        <button type="button" className={BTN} aria-label={`${label} hold here`} onClick={onHoldHere}>
          Hold here
        </button>
      </div>
      <select className={SELECT} aria-label={`${label} clip`} value={clip} onChange={(e) => onClip(e.target.value)}>
        {!clipKnown && <option value={clip}>{clip}</option>}
        <optgroup label="Gameplay">
          {GAMEPLAY_CLIPS.map(([id, clipName]) => (
            <option key={id} value={id}>
              {clipName}
            </option>
          ))}
        </optgroup>
        {POSE_KINDS.map(([kind, groupLabel]) => {
          const inKind = poses.filter((p) => p.kind === kind)
          if (inKind.length === 0) return null
          return (
            <optgroup key={kind} label={groupLabel}>
              {inKind.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )
        })}
      </select>
      {poses.length === 0 && (
        <p className="text-xs text-muted-foreground">Poses need the game installed; gameplay idles only.</p>
      )}
      <div className="flex items-center gap-2.5">
        <label className="flex items-center gap-1.5 text-xs text-foreground">
          <input type="checkbox" checked={loop} onChange={(e) => onLoop(e.target.checked)} />
          Loop
        </label>
        <label className="flex items-center gap-1.5 text-xs text-foreground">
          <input
            type="checkbox"
            checked={weapon === 'hide'}
            onChange={(e) => onWeapon(e.target.checked ? 'hide' : 'keep')}
          />
          Hide weapon
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className={NUM_LABEL}>Blend</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} blend`}
          value={String(blendMs)}
          onChange={(e) => {
            const value = readNumberField(e.target.value)
            if (value !== null) onBlendMs(value)
          }}
        />
        <span className={NUM_LABEL}>Turn</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} turn`}
          value={String(turnMs)}
          onChange={(e) => {
            const value = readNumberField(e.target.value)
            if (value !== null) onTurnMs(value)
          }}
        />
        <span className={NUM_LABEL}>Pitch</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} pitch`}
          value={String(pitch)}
          onChange={(e) => {
            const value = readNumberField(e.target.value)
            if (value !== null) onPitch(value)
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className={NUM_LABEL}>Heading</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} heading`}
          value={heading === null ? '' : String(heading)}
          onChange={(e) => onOptionalNumber(e.target.value, onHeading)}
        />
        <span className={NUM_LABEL}>Until</span>
        <input
          className={NUM_INPUT}
          type="number"
          aria-label={`${label} until`}
          value={until === null ? '' : String(until)}
          onChange={(e) => onOptionalNumber(e.target.value, onUntil)}
        />
        <button type="button" className={BTN} aria-label={`${label} face camera`} onClick={onFaceCamera}>
          Face camera
        </button>
      </div>
      <label className="flex items-center gap-1.5 text-xs text-foreground">
        <input type="checkbox" checked={frozen} onChange={(e) => onFreeze(e.target.checked)} />
        Freeze world here
      </label>
      <p className="text-xs text-muted-foreground">The world stops at this hold; the camera keeps moving.</p>
    </div>
  )
}
