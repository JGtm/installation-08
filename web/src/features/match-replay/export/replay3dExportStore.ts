// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * replay3dExportStore.ts — THE LOADED 3D SCENE, lent to the video export.
 *
 * The 3D view (`Replay3DView`, loaded on demand with three.js) registers itself here once its
 * map is ready; the export and its dialog read it. This module carries only types: the page's
 * bundle does not pull in three.js just for this.
 *
 * The export TAKES the displayed scene rather than building a second one: the map weighs
 * hundreds of MiB in graphics memory, and its render textures (shadows, environment) belong to
 * the WebGL context that created them. During the export, the scene renders at the file's size
 * with the chosen camera and followed player, and the on-screen view goes silent; at the end,
 * everything comes back (`endExport`). One 3D view per page.
 */
import { useSyncExternalStore } from 'react'

import type { FilmAllegiance } from '@/lib/replay/filmAllegiance'
import type { ReplayDocumentReady } from '@/lib/replay/replayNormalize'

import type { ReplayLocale } from '../i18n/i18n'
import type { ReplayKill } from '../model/killFeedLogic'
import type { PreparedCallouts } from '../model/mapCallouts'
import type { ReplayWindowBounds } from '../model/replayWindow'
import type { PlayerFilter3d } from '../scene3d/playerVisibility3d'
import type { TopDownImageRequest } from '../scene3d/topDownFrameLogic'
import type { HeldWeapon } from '../scene3d/redReticle3d'
import type { CameraMode3d } from '../scene3d/replayScene3d'

/** A 3D export's setup: the file's size, the camera and the followed player. */
export interface Export3dSetup {
  width: number
  height: number
  camera: CameraMode3d
  pov: string | null
  /** The clip's first frame: the free camera taken for the export is placed there. */
  frame: number
  /**
   * Milliseconds of match per document frame (`doc.frameIntervalMs`). During the export the
   * scene's time-based motion (third-person spring arm, clouds) runs on MATCH time derived from
   * the posed frames, never on the wall clock, which in an offline export measures render cost.
   */
  frameMs: number
  /**
   * Supersampling: the 3D frame renders at this many times the file's size on each side and is
   * filtered down to it (2x2 box in linear light). Absent or 1: the file's size, as before.
   */
  supersample?: 1 | 2
  /**
   * What the scene itself composes into each exported frame besides the 3D image: its own radar and
   * its own HUD. Absent: neither, the frame is the 3D scene alone, as the app's own video export
   * wants it (it composes its own). A host that renders clips through the package asks for both to
   * get the game's look.
   */
  overlays?: Export3dOverlays
}

/** The scene's own overlays in an exported frame (`Export3dSetup.overlays`); each is off unless asked. */
export interface Export3dOverlays {
  /**
   * True draws the scene's corner minimap (the radar) over the frame, where and as the screen draws it, at
   * the file's size. It is drawn even when the host hides it on screen (`SceneHost.minimap` false), and
   * only while the camera follows a player (first or third person), as on screen.
   */
  minimap?: boolean
  /**
   * The scene's own HUD, painted over the frame after the 3D image: the followed player's shield,
   * weapon, ammo and grenades, the match clock and score, and the kill feed, with the same text as on
   * screen. True takes everything from the scene, which holds the document, the kills, the play
   * window, the time limit and the locale of the host's last `update`; an object overrides some of it.
   * The HUD follows `Export3dSetup.pov` and the camera as the screen does (first person adds the aim, free
   * camera keeps the clock, score and feed only), and respects the host's `solo` and `hidden` lists and
   * `killFeed`. With no followed player (`pov` null) there is no HUD, as on screen. It loads its fonts
   * and images when the export begins: `exportPendingLoads` reports that load, and a frame drawn before
   * it settles has no HUD (the export renders it again once the promise resolves, as for any pending load).
   */
  hud?: boolean | Export3dHudInputs
}

/** What the host may give the exported HUD in place of what the scene holds; every field is optional. */
export interface Export3dHudInputs {
  /** The match's kills for the feed (`PageAction3dInputs.kills`); the `solo` and `hidden` lists still apply to them. */
  kills?: readonly ReplayKill[]
  /** The gameplay window that realigns the clock with the match; null: the whole film. */
  playWindow?: ReplayWindowBounds | null
  /** The match's time limit in ms (the clock counts down from it); null: it counts up. */
  timeLimitMs?: number | null
  /** A locale code for the HUD's text; one the scene does not ship falls back to its default. */
  locale?: string
}

/** What the view holds for the exported HUD besides the document, the kills and the player lists the scene already reads. */
export interface ExportHudView {
  locale: ReplayLocale
  playWindow: ReplayWindowBounds | null
  timeLimitMs: number | null
  /** The map's named areas the view loaded: the place label. */
  callouts: PreparedCallouts | null
  /** False when the host draws its own kill feed. */
  killFeed: boolean
}

/** Everything the exported HUD is built from, as the scene gathers it (`ReplayScene3d.exportHudSource`). */
export interface ExportHudScene extends ExportHudView {
  doc: ReplayDocumentReady
  /** The match's kills, before the `solo` and `hidden` lists are applied. */
  kills: readonly ReplayKill[]
  players: PlayerFilter3d
}

/**
 * One subframe of a motion-blurred export frame (`exportFrame`), in time order. The scene poses
 * each, draws the `render` ones and averages them; the `center` one's camera and tags are the
 * file frame's (camera track, name tags, HUD).
 */
export interface ExportSubframe3d {
  /** The film frame posed (fractional). */
  frame: number
  /** Drawn and added to the average; false: posed only (an even count's exact center). */
  render: boolean
  /** The file frame's exact time. */
  center: boolean
  /** Called right before the subframe is posed: a camera-script export sets its time here. */
  before?: () => void
}

/** A player tag projected into the exported image, in file pixels. */
export interface ExportTag3d {
  x: number
  y: number
  name: string
  /** The player's color, resolved to a CSS string (a canvas does not read theme variables). */
  color: string
  /** Opacity the screen's distance rule gave it (1 full, a fade between, 0 never painted). */
  opacity: number
}

/** What the scene lends to the export. */
export interface Replay3DExportSource {
  readonly players: readonly { xuid: string; name: string }[]
  /** Takes the scene: renders at the file's size, camera and followed player set, on-screen view silent. */
  beginExport(setup: Export3dSetup): void
  /**
   * Poses frame `frame`, renders it and returns a 2D canvas read out of the drawing buffer right
   * after the render (`exportReadback3d`), valid until the next call. Never the WebGL canvas: in a
   * hidden tab that one kept serving the first exported image.
   *
   * `subframes` (motion blur): the frame is the GPU average of those poses instead of the single
   * pose at `frame`; the tags and camera read afterwards are the `center` subframe's. Absent:
   * the single pose, exactly as without motion blur.
   *
   * With `Export3dSetup.overlays` the returned canvas also carries the scene's own minimap and HUD,
   * composed at the file's size; without it, the 3D scene alone.
   */
  exportFrame(frame: number, subframes?: readonly ExportSubframe3d[]): HTMLCanvasElement
  /** The visible tags of the last rendered frame. */
  exportTags(): readonly ExportTag3d[]
  /**
   * Null when nothing the scene draws is still loading; otherwise a promise that resolves once
   * the pending loads (weapon models, armor, first-person rigs a frame just asked for) settled,
   * with `true` if it gave up waiting. The export then renders the frame AGAIN, so that no frame
   * is encoded with a model missing because it was still in flight. The scene's own HUD (`overlays.hud`)
   * counts as one of these loads while its fonts and images arrive.
   */
  exportPendingLoads(): Promise<boolean> | null
  /**
   * The map alone seen from above as an image file, in the world rectangle and the pixel size the host asks for
   * (`TopDownImageRequest`: the host's own 2D map calibration), cut at the heights given (default: the heights the
   * match walked); transparent where the map draws nothing. Rendered at once on the scene's renderer, whatever the
   * view on screen. Rejects while the map is not loaded.
   */
  renderTopDownImage?(req: TopDownImageRequest): Promise<Blob>
  /** Returns the scene to the on-screen view (size, camera, followed player). */
  endExport(): void
  /**
   * The red-reticle test (an enemy under the first-person aim) at the frame just rendered, the
   * same one the live HUD runs: the export HUD paints the reticle hostile red with it.
   */
  redReticle?(frame: number, allegiance: Pick<FilmAllegiance, 'ofXuid'>, held: HeldWeapon | null): boolean
  /** The camera as it drew the frame just rendered (the export's camera track). */
  exportCamera?(): ExportCamera3d
  /** The exposure of the frame just rendered (the export's clipping check), null before any. */
  exportExposure?(): ExportExposure3d | null
}

/** One exported frame's exposure record (`export/clipMetric.ts`, `scene3d/highlightCeiling3d.ts`). */
export interface ExportExposure3d {
  /** Percent (0..100) of the frame's sampled pixels clipped to white (`clippedPct`). */
  clippedPct: number
  /** The highlight ceiling the frame was drawn with, in stops (0 or less); null while it was off. */
  ceilingStops: number | null
  /** `clippedPct`'s lit-surface share (`clipMetric.clippedSplit`); absent while the ceiling was off. */
  surfaceClippedPct?: number
  /** `clippedPct`'s emission share (light given off, transparent effects); absent likewise. */
  emissionClippedPct?: number
}

/**
 * The camera of one rendered frame, in WORLD coordinates (the film's and the camera script's:
 * world units, z up), so a track compares directly with a script's points.
 */
export interface ExportCamera3d {
  pos: [number, number, number]
  /** Unit view direction. */
  dir: [number, number, number]
  /** Vertical field of view, degrees. */
  fov: number
  /** The script's look point at this frame, when a camera script posed it; null otherwise. */
  target: [number, number, number] | null
  /**
   * The distance (world units) from the camera to the first map surface between it and `target`:
   * the subject is hidden by a wall, or the camera sits inside one (0 or near 0). Surfaces nearer
   * than a script's cutaway `near` (else the camera's near plane) are cut away and ignored. Null
   * when the line of sight is clear or there is no target.
   */
  sightBlockedAt?: number | null
  /**
   * The fraction (0 to 1) of the frame covered by map geometry nearer to the camera than 35% of
   * the camera-to-`target` distance and beyond that same cut (a 12 x 7 grid of rays,
   * `scene3d/cameraSight3d.nearCoverOf`): a wall slab filling part of the shot. Null without a
   * target.
   */
  nearCover?: number | null
}

/** The view's registration: the scene, and the screen's state used as the dialog's default. */
export interface Replay3DExportEntry {
  source: Replay3DExportSource
  /** The 3D view is on screen: the export offers 3D by default. */
  live: boolean
  camera: CameraMode3d
  pov: string | null
  /** The map's named areas the view loaded (`useMapCallouts`): the export HUD's place label. */
  callouts?: PreparedCallouts | null
  /** The variant layer is still being built or posed: a clip rendered now would leave its objects out. */
  layerPending?: boolean
}

let entry: Replay3DExportEntry | null = null
const listeners = new Set<() => void>()

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function snapshot(): Replay3DExportEntry | null {
  return entry
}

/** Registers the 3D view; returns the unregister function (a no-op if another registration replaced it). */
export function registerReplay3DExport(next: Replay3DExportEntry): () => void {
  entry = next
  for (const fn of listeners) fn()
  return () => {
    if (entry !== next) return
    entry = null
    for (const fn of listeners) fn()
  }
}

/** The registered 3D view, `null` with no 3D map loaded. */
export function replay3DExportEntry(): Replay3DExportEntry | null {
  return entry
}

/** Same read, and a re-render on every registration change. */
export function useReplay3DExport(): Replay3DExportEntry | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
