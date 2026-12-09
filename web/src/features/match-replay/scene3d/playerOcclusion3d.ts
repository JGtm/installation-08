// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * playerOcclusion3d.ts — pure logic for the test of players fully occluded by the map's opaque
 * structure (`SurfaceCaster`'s `surfaceCaster()`, never the raycaster, never a visibility change):
 * which in-frustum players are fully blocked, and for how long. Nothing in this file renders, hides,
 * or moves anything; it only samples points and casts sight rays through a callback the caller
 * supplies.
 *
 * `samplePoints` lays out a small bracket of points on a player's capsule (feet to above the head,
 * the axis and both sides), slightly larger than the body so a grazing ray still counts as blocked.
 * The points rotate through JITTER_PHASES patterns, one a frame, so over a cycle the body is sampled
 * about four times as densely as one pattern does; the caller may add points for what sticks out of
 * the capsule (the right hand, the far end of the held weapon: `weaponFarEnd`).
 *
 * `OcclusionTrack` is a player's state: the debounce (hidden only after HIDE_AFTER_FRAMES tested
 * frames with every point blocked, two full jitter cycles), the show-hold (once shown, not hidden
 * again for SHOW_HOLD_FRAMES), and the costs it saves:
 * - per sample point, the triangle that last blocked it: re-tested first with an exact ray-triangle
 *   test, so a player hidden by the same wall costs no cast at all; only a miss casts again;
 * - the point that came back clear last is tested first, so a visible player costs one ray;
 * - a player not in a blocked streak is tested every VISIBLE_TEST_EVERY frames only (staggered by
 *   its slot), staying "not hidden" between tests; a player in a streak is tested every frame.
 */
import * as THREE from 'three'
import { BODY_RADIUS, HEAD_TOP } from './body3d'

/**
 * The census published on `window.__it3dOcclusion` while `window.__it3dOcclusionOn` is set
 * (read once per rendered perspective frame; off by default, so none of this runs otherwise). The
 * per-frame fields describe the frame just rendered; the `sum*`/`frames` fields are running totals
 * since the flag was last turned on, so a reader can average over a few seconds with one read.
 */
export interface OcclusionCensus {
  /** Players in the view frustum this frame (the same in-view rule as outline3d's `plan`). */
  inView: number
  /** Of `inView`, players the track calls hidden (debounced, past the show-hold). */
  hidden: number
  /** Of `inView`, players tested this frame with every sample point blocked (before the debounce). */
  blockedNow: number
  /** Sample points tested this frame across every in-view player (by the cached blocker or a cast). */
  rays: number
  /** Of `rays`, the real sight casts this frame (the cached blocker missed, or there was none). */
  casts: number
  /** Wall time (ms) of the whole test this frame (performance.now difference). */
  ms: number
  /** True if the caster this census rides can hit a see-through surface (glass), which would over-count. */
  glassBlocks: boolean
  frames: number
  sumInView: number
  sumHidden: number
  sumRays: number
  sumCasts: number
  sumMs: number
  /**
   * Which test filled the census: 'queries' (`playerQuery3d`, the GPU's occlusion queries: `rays`
   * then counts the queries issued this frame and `casts` is 0) or 'rays' (this file's sight rays).
   */
  mode?: 'queries' | 'rays'
  /** The queries only: frames between asking and reading, for the last answer read. */
  latency?: number
  /** The queries only: resets (`PlayerQueries.resetAll` with a reason) since the flag turned on. */
  resets?: number
  /** The queries only: why the last reset happened ('seek', 'cut', 'mode', 'pov', 'view',
   *  'free-camera', 'context'), null before any. */
  lastReset?: string | null
}

declare global {
  interface Window {
    /**
     * Set by the lead's console tools to run the occlusion test (off by default: no per-frame cost
     * otherwise): true runs the GPU's occlusion queries (`playerQuery3d`), 'rays' this file's sight rays.
     */
    __it3dOcclusionOn?: boolean | 'rays'
    /** The latest census (`OcclusionCensus`), published once per rendered perspective frame while the flag above is on. */
    __it3dOcclusion?: OcclusionCensus
  }
}

/** resetCensusSums: the running totals and `frames` back to zero (the frame the flag turns on). */
export function resetCensusSums(c: OcclusionCensus): void {
  c.frames = 0
  c.sumInView = 0
  c.sumHidden = 0
  c.sumRays = 0
  c.sumCasts = 0
  c.sumMs = 0
}

/** The sample patterns `samplePoints` rotates through, one a frame. */
export const JITTER_PHASES = 4
/** Tested frames, consecutive, with every point blocked before a player is hidden: two full jitter cycles. */
export const HIDE_AFTER_FRAMES = 2 * JITTER_PHASES
/** Once a hidden player shows, it is not hidden again for this many frames (no flicker at a wall's edge). */
export const SHOW_HOLD_FRAMES = 30
/** A player not in a blocked streak is tested once every this many frames (staggered by its slot). */
export const VISIBLE_TEST_EVERY = 3

/** The capsule is this much larger than the body on every side, so a grazing ray still counts as blocked. */
const MARGIN = 0.05
/** Half the body's width, enlarged by MARGIN: the farthest a sample sits from the body axis. */
export const SAMPLE_HALF_WIDTH = BODY_RADIUS + MARGIN
/** Where the lowest sample sits relative to the feet (root): a small margin below them. */
export const SAMPLE_BOTTOM = -MARGIN
/** The full sampled height, from SAMPLE_BOTTOM to a small margin above HEAD_TOP. */
const CAPSULE_HEIGHT = HEAD_TOP + MARGIN * 2
/** The highest sample, relative to the feet. */
export const SAMPLE_TOP = SAMPLE_BOTTOM + CAPSULE_HEIGHT
/** Axis points per pattern below the top one; with the top one, AXIS_POINTS points along the axis. */
const AXIS_STEPS = 4
const AXIS_POINTS = AXIS_STEPS + 1
/**
 * Per phase, the axis points' sideways shift (fraction of SAMPLE_HALF_WIDTH along the camera's
 * right), so the axis column is not one line.
 */
const AXIS_SHIFT: readonly number[] = [0, 1 / 3, -1 / 3, 0]
/** The band (fractions of CAPSULE_HEIGHT) the left/right pairs sample: hips to shoulders. */
const SIDE_LOW = 0.15
const SIDE_HIGH = 0.85
/** Left/right pairs per pattern. */
const SIDE_PAIRS = 2
/** Per phase, the side points' distance from the axis (fraction of SAMPLE_HALF_WIDTH). */
const SIDE_WIDTH: readonly number[] = [1, 0.5, 1, 0.75]

/** How many capsule points `samplePoints` writes into `out`. */
export const CAPSULE_POINT_COUNT = AXIS_POINTS + SIDE_PAIRS * 2
/** The most points one player is tested with: the capsule's, the right hand, the weapon's far end. */
export const MAX_SAMPLE_POINTS = CAPSULE_POINT_COUNT + 2

/** jitterPhase: the sample pattern of frame `frame` (every player shares it). */
export function jitterPhase(frame: number): number {
  return ((frame % JITTER_PHASES) + JITTER_PHASES) % JITTER_PHASES
}

/**
 * samplePoints: writes CAPSULE_POINT_COUNT points bracketing the player's capsule into `out`
 * (preallocated Vector3s; mutated in place, nothing allocated here), in pattern `phase`
 * (0..JITTER_PHASES-1). `root` is the player's feet (world position); `up` is the vertical axis to
 * sample along; `cameraRight` is the axis the side points are offset along, so they always face
 * the camera's left and right rather than the player's own facing.
 *
 * Along the axis, pattern k samples the fractions (i + k/4) / 4 of the height for i = 0..3, plus
 * the top: over a cycle, 16 heights instead of 5. The two side pairs sample the band SIDE_LOW to
 * SIDE_HIGH at eight evenly spread heights over a cycle (pair j, pattern k: level 4j + k), at the
 * width SIDE_WIDTH[k]. Every point stays within SAMPLE_HALF_WIDTH of the axis and between
 * SAMPLE_BOTTOM and SAMPLE_TOP.
 */
export function samplePoints(root: THREE.Vector3, cameraRight: THREE.Vector3, up: THREE.Vector3, phase: number, out: THREE.Vector3[]): void {
  const k = jitterPhase(phase)
  const shift = AXIS_SHIFT[k] * SAMPLE_HALF_WIDTH
  let i = 0
  for (let s = 0; s < AXIS_STEPS; s++) {
    const f = (s + k / JITTER_PHASES) / AXIS_STEPS
    out[i++].copy(root).addScaledVector(up, SAMPLE_BOTTOM + f * CAPSULE_HEIGHT).addScaledVector(cameraRight, shift)
  }
  out[i++].copy(root).addScaledVector(up, SAMPLE_TOP).addScaledVector(cameraRight, shift)
  const width = SIDE_WIDTH[k] * SAMPLE_HALF_WIDTH
  const levels = SIDE_PAIRS * JITTER_PHASES
  for (let j = 0; j < SIDE_PAIRS; j++) {
    const f = SIDE_LOW + ((j * JITTER_PHASES + k + 0.5) / levels) * (SIDE_HIGH - SIDE_LOW)
    const y = SAMPLE_BOTTOM + f * CAPSULE_HEIGHT
    out[i++].copy(root).addScaledVector(up, y).addScaledVector(cameraRight, width)
    out[i++].copy(root).addScaledVector(up, y).addScaledVector(cameraRight, -width)
  }
}

/**
 * weaponFarEnd: the far end of a held weapon model (its muzzle end), in the model's own frame: the
 * center of the +X face of the box holding its meshes (the weapon's barrel is its X, `avatar3d`
 * GRIP_TO_WEAPON). Null when the model has no mesh. Computed once per model (the caller caches it):
 * it walks the model's meshes and their geometry boxes.
 */
export function weaponFarEnd(model: THREE.Object3D): THREE.Vector3 | null {
  const box = new THREE.Box3()
  const part = new THREE.Box3()
  const rel = new THREE.Matrix4()
  model.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    if (!mesh.geometry.boundingBox || mesh.geometry.boundingBox.isEmpty()) return
    // The mesh's matrix relative to the model: its own and its parents' below the model.
    rel.identity()
    for (let p: THREE.Object3D | null = mesh; p && p !== model; p = p.parent) {
      if (p.matrixAutoUpdate) p.updateMatrix()
      rel.premultiply(p.matrix)
    }
    box.union(part.copy(mesh.geometry.boundingBox).applyMatrix4(rel))
  })
  if (box.isEmpty()) return null
  return new THREE.Vector3(box.max.x, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2)
}

/**
 * A sight cast: the same shape as `SurfaceCaster.cast(from, dir, length, true, triangle)`. A truthy
 * result is a hit (it blocks); on a hit, the cast writes the hit triangle's world vertices into
 * `triangle`.
 */
export type SightCastFn = (from: THREE.Vector3, dir: THREE.Vector3, length: number, triangle: THREE.Triangle) => unknown

/** What the test cost this frame, summed by the caller across players (reset by it each frame). */
export interface OcclusionRayStats {
  /** Points tested (by a cached blocker or a cast). */
  rays: number
  /** Real sight casts. */
  casts: number
}

/** A hit must fall this much short of the sampled point to count (the point itself is not "behind" its own surface). */
const HIT_EPSILON = 0.02

const CLEAR = 0
const BLOCKED = 1
const SKIPPED = 2

const scratchDir = new THREE.Vector3()
const scratchRay = new THREE.Ray()
const scratchHit = new THREE.Vector3()

/**
 * OcclusionTrack: one player's occlusion state. `step` runs the frame's test (or skips it for a
 * player not in a blocked streak, off its stagger slot) and returns whether the player is hidden:
 * HIDE_AFTER_FRAMES consecutive tested frames with every point blocked, and not within
 * SHOW_HOLD_FRAMES of having shown. The first clear point shows the player at once. `reset` (a
 * player that left the frustum, or is not drawn) starts over from not hidden.
 */
export class OcclusionTrack {
  /** Consecutive tested frames with every point blocked. */
  streak = 0
  /** What `step` (or `update`) last returned. */
  hidden = false
  /** Frames left during which the player may not be hidden again (it showed). */
  hold = 0
  /** This frame's test ran. */
  testedNow = false
  /** This frame's test ran and found every point blocked. */
  blockedNow = false
  /** The point that came back clear last: tested first. */
  lastClear = 0
  /** The stagger slot (0..VISIBLE_TEST_EVERY-1): which frames test a player not in a streak. */
  readonly slot: number
  /** Per point, the triangle that last blocked it (world space), valid where `valid` says so. */
  private readonly blockers: THREE.Triangle[] = Array.from({ length: MAX_SAMPLE_POINTS }, () => new THREE.Triangle())
  private readonly valid: boolean[] = new Array<boolean>(MAX_SAMPLE_POINTS).fill(false)
  /** The caster the blockers came from: another one (a new surface set) drops them. */
  private casterKey: unknown = null

  constructor(slot = 0) {
    this.slot = ((slot % VISIBLE_TEST_EVERY) + VISIBLE_TEST_EVERY) % VISIBLE_TEST_EVERY
  }

  /** wantsTest: a player in a blocked streak every frame; any other on its stagger slot only. */
  wantsTest(frame: number): boolean {
    return this.streak > 0 || (frame + this.slot) % VISIBLE_TEST_EVERY === 0
  }

  /**
   * step: this frame's test of the first `count` of `points` seen from `eye`, through `cast` (the
   * caster `casterKey`; a different key from the last frame drops the cached blockers). `frame`:
   * the census's frame number (the stagger). Adds to `stats`. Returns whether the player is hidden.
   */
  step(eye: THREE.Vector3, points: readonly THREE.Vector3[], count: number, cast: SightCastFn, casterKey: unknown, frame: number, stats: OcclusionRayStats): boolean {
    this.testedNow = this.wantsTest(frame)
    this.blockedNow = this.testedNow && this.allBlocked(eye, points, count, cast, casterKey, stats)
    return this.update(this.testedNow ? this.blockedNow : null)
  }

  /**
   * update: the debounce and the show-hold, for a frame whose test found every point blocked
   * (true), a point clear (false), or did not run (null: the streak holds, and a player whose test
   * may be skipped has no streak). Returns whether the player is hidden.
   */
  update(blocked: boolean | null): boolean {
    if (blocked !== null) this.streak = blocked ? this.streak + 1 : 0
    if (this.hold > 0) this.hold--
    const hide = this.streak >= HIDE_AFTER_FRAMES && this.hold === 0
    if (this.hidden && !hide) this.hold = SHOW_HOLD_FRAMES
    this.hidden = hide
    return hide
  }

  reset(): void {
    this.streak = 0
    this.hidden = false
    this.hold = 0
    this.testedNow = false
    this.blockedNow = false
  }

  /**
   * allBlocked: every one of the first `count` points blocked, the last clear point tested first,
   * stopping at the first clear one. With no point tested (the camera sits on every point), the
   * player is not blocked.
   */
  private allBlocked(eye: THREE.Vector3, points: readonly THREE.Vector3[], count: number, cast: SightCastFn, casterKey: unknown, stats: OcclusionRayStats): boolean {
    if (casterKey !== this.casterKey) {
      this.casterKey = casterKey
      this.valid.fill(false)
    }
    const n = Math.min(count, points.length, MAX_SAMPLE_POINTS)
    const first = this.lastClear < n ? this.lastClear : 0
    let blocked = 0
    for (let m = 0; m < n; m++) {
      // m = 0 is the last clear point; then every other point in order.
      const i = m === 0 ? first : m - 1 < first ? m - 1 : m
      const r = this.testPoint(i, eye, points[i], cast, stats)
      if (r === CLEAR) {
        this.lastClear = i
        return false
      }
      if (r === BLOCKED) blocked++
    }
    return blocked > 0
  }

  /**
   * testPoint: is point `i` (at `point`) blocked from `eye`? First by its cached blocker (an exact
   * ray-triangle test on the same shortened segment), else by a sight cast whose hit becomes the
   * new cached blocker.
   */
  private testPoint(i: number, eye: THREE.Vector3, point: THREE.Vector3, cast: SightCastFn, stats: OcclusionRayStats): number {
    scratchDir.copy(point).sub(eye)
    const distance = scratchDir.length()
    if (!(distance > HIT_EPSILON)) return SKIPPED // the camera is already at (or past) the point: nothing to block it
    scratchDir.multiplyScalar(1 / distance)
    const length = distance - HIT_EPSILON
    stats.rays++
    const tri = this.blockers[i]
    if (this.valid[i]) {
      scratchRay.origin.copy(eye)
      scratchRay.direction.copy(scratchDir)
      const hit = scratchRay.intersectTriangle(tri.a, tri.b, tri.c, false, scratchHit)
      if (hit && hit.distanceToSquared(eye) <= length * length) return BLOCKED
    }
    stats.casts++
    if (cast(eye, scratchDir, length, tri)) {
      this.valid[i] = true
      return BLOCKED
    }
    this.valid[i] = false
    return CLEAR
  }
}
