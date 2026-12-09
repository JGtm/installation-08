// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

/**
 * IdleDraw: stops the 3D view's frame loop from drawing a still picture (Jordan, 2026-11-30: a
 * paused match kept the GPU drawing the same frame at refresh rate). The loop asks `shouldDraw`
 * before each frame and reports each drawn frame's film frame and view key (`ReplayScene3d.viewKey`:
 * camera, projection, canvas size, exposure). Once both have held still for `settleMs` of drawn
 * frames (long enough for the wall-clock exposure easing to land), the view rests: frames are
 * skipped until the film frame moves or `wake` is called (input, a resize, a tool).
 */
/**
 * What kept the view awake last (`IdleDraw.state`, `window.__it3dIdle()`): the soak reads it when a
 * paused view draws (pkg93, 2026-12-04: twice in 24 paused reads the GPU stayed at 78-81 %).
 * `moved` is -1 for the film frame, else the view key's index (ReplayScene3d.viewKey: 0-15 the
 * camera's world matrix, 16-31 its projection, 32-33 the canvas size, 34 the exposure step, 35 the
 * top view, 36 the mode), with the value before and after.
 */
export type IdleState = {
  resting: boolean
  /** Changes of film frame or view key seen since the view was made. */
  moves: number
  /** Wakes from input or a tool since the view was made. */
  wakes: number
  moved: number | null
  from: number | null
  to: number | null
  /** How long the picture has held still (ms), 0 right after a change. */
  stillMs: number
}

export class IdleDraw {
  private key: number[] = []
  private film = Number.NaN
  private stillSince = 0
  private resting = false
  private readonly settleMs: number
  private moves = 0
  private wakes = 0
  private moved: number | null = null
  private from: number | null = null
  private to: number | null = null

  constructor(settleMs = IDLE_SETTLE_MS) {
    this.settleMs = settleMs
  }

  /** Whether the next frame must be drawn: always, unless resting on the same film frame. */
  shouldDraw(film: number): boolean {
    return !(this.resting && film === this.film)
  }

  /** Whether the view is resting (no frame drawn). */
  get isResting(): boolean {
    return this.resting
  }

  /** Called after each drawn frame with its film frame and view key. */
  drawn(film: number, key: ArrayLike<number>, nowMs: number): void {
    let at = film !== this.film ? -1 : key.length !== this.key.length ? key.length : -2
    if (at === -2) {
      for (let i = 0; i < key.length; i++) {
        if (!sameKeyValue(key[i]!, this.key[i]!)) { at = i; break }
      }
    }
    const moved = at !== -2
    if (moved && !Number.isNaN(this.film)) {
      this.moves++
      this.moved = at
      this.from = at === -1 ? this.film : this.key[at] ?? null
      this.to = at === -1 ? film : key[at] ?? null
    }
    if (moved || this.resting) {
      this.film = film
      this.key = Array.from(key)
      this.stillSince = nowMs
      this.resting = false
      return
    }
    if (nowMs - this.stillSince >= this.settleMs) this.resting = true
  }

  /** Something outside the film changed what the view shows: draw again, and settle anew. */
  wake(nowMs: number): void {
    this.wakes++
    this.resting = false
    this.stillSince = nowMs
  }

  /** What the view is doing and what moved it last (`IdleState`). */
  state(nowMs: number): IdleState {
    return { resting: this.resting, moves: this.moves, wakes: this.wakes, moved: this.moved, from: this.from, to: this.to, stillMs: this.resting ? nowMs - this.stillSince : Math.max(0, nowMs - this.stillSince) }
  }
}

/**
 * sameKeyValue: two view key values are the same within `KEY_TOLERANCE` of the larger (at least 1).
 * The camera's matrix is recomputed every frame by a smoothing that closes on its target without
 * ever landing: paused on pkg95 (Solitude, 2026-12-04 soak) one element moved by about 1e-15 a
 * frame (-0.161129472906807 to ...808), so an exact key changed 60 times a second and the still
 * view drew at 36 % GPU. The tolerance is far below a visible change (1e-7 of a unit at a
 * hundred units); an integer value (canvas size, exposure step, view, mode) is compared exactly
 * in effect. The key kept is the one last moved from, so a slow drift still moves it once it adds
 * up past the tolerance.
 */
export function sameKeyValue(a: number, b: number): boolean {
  if (a === b) return true
  return Math.abs(a - b) <= KEY_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b))
}

/** The relative tolerance of a view key value (`sameKeyValue`). */
export const KEY_TOLERANCE = 1e-9

/**
 * exposureKey: the tone exposure as the view key holds it, in steps of 1/256 of a stop (0.27 %,
 * a fraction of one 8-bit level). The auto exposure's reading of a still picture is not exactly
 * still: paused mid-film on pkg85 (Solitude, first person, 2026-12-04) it moved by up to 8e-5 a
 * frame around 0.8471 for a minute and more, so an exact key never rested and the paused view
 * drew 130 frames a second at 97 % GPU. Easing still keeps the view awake until it is within a
 * step of where it lands.
 */
export function exposureKey(exposure: number): number {
  return exposure > 0 && Number.isFinite(exposure) ? Math.round(Math.log2(exposure) * 256) : 0
}

/**
 * ExposureStep: `exposureKey` with hysteresis. A plain rounding flips on every frame when the
 * exposure settles on a step's edge (log2 x 256 at k + 0.5): the still picture's jitter (about 0.03
 * of a step) crosses the edge back and forth, the view key changes every frame and the paused view
 * never rests. The held step moves only once the exposure is `EXPOSURE_HOLD` steps from it, which a
 * visible change (a 1 % step is 3.7 steps) does at once and the jitter never does.
 */
export class ExposureStep {
  private held: number | null = null

  key(exposure: number): number {
    if (!(exposure > 0) || !Number.isFinite(exposure)) {
      this.held = null
      return 0
    }
    const v = Math.log2(exposure) * 256
    if (this.held === null || Math.abs(v - this.held) >= EXPOSURE_HOLD) this.held = Math.round(v)
    return this.held
  }
}

/** How far (in 1/256-stop steps) the exposure must move from the held step to move the key. */
export const EXPOSURE_HOLD = 0.75

declare global {
  interface Window {
    /** The shown view's IdleDraw state (Replay3DView): what kept a paused view drawing last. */
    __it3dIdle?: () => IdleState
  }
}

/** How long a still view keeps drawing before it rests (ms): the exposure easing's settle. */
export const IDLE_SETTLE_MS = 5000

/** The window events that wake a resting view: any input can move the camera or change a setting. */
export const IDLE_WAKE_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup', 'resize'] as const
