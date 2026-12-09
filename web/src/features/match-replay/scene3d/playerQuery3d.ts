// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * playerQuery3d.ts — WHICH PLAYERS THE MAIN CAMERA CANNOT SEE, ASKED OF THE GPU.
 *
 * The replacement for the sight rays of `playerOcclusion3d` (which cost 0.6 to 2.8 ms a frame and
 * sample points only): each frame, each player inside the view frustum gets an invisible box around
 * it, drawn inside the main scene pass after the opaque geometry and wrapped in a WebGL2
 * `ANY_SAMPLES_PASSED_CONSERVATIVE` query. The GPU answers whether any pixel of the box passed the
 * depth test against everything drawn so far (map, decor, props, the visible players; glass writes
 * no depth, so it hides nothing). The answer is read one to three frames later, never waited for.
 *
 * WHERE THE BOXES DRAW. One proxy mesh per player under this module's own root (never under an
 * avatar: `playerHide3d` moves every mesh under a hidden avatar to other layers), on
 * `PLAYER_QUERY_LAYER` alone. The main camera sees that layer only for the duration of the scene
 * pass's own render (`postFx3d`'s scene pass wrapper), so the exposure meter, the outline mask, the
 * after-occlusion pass, the no-bloom redraw (it draws its sparks one by one), the minimap, the
 * top-down view and every capture never draw them. The material is transparent with the render
 * order just after the highlight meter's probe (`PROBE_RENDER_ORDER`): three draws them after its
 * whole opaque list, before any real transparent object. It writes no color, no depth and no
 * stencil, so a box never changes a pixel. A proxy is visible only on the frame it is armed, and
 * hides itself once drawn: at most one box draw per player per frame.
 *
 * THE QUERY. The proxy's `onBeforeRender` begins its query, its `onAfterRender` ends it: the query
 * holds exactly that one draw (both sides, should the single-pass switch ever be off). A proxy has
 * at most one query in flight; a player whose answer is still pending gets no box that frame.
 * Occlusion queries and the timer queries (`gpuTimer3d`, `passGpuTimer3d`, TIME_ELAPSED_EXT) are
 * separate targets, each with its own active slot (WebGL2 and EXT_disjoint_timer_query_webgl2), so
 * an occlusion query begun inside a timed pass leaves the timer segment running.
 *
 * THE STATE (`QueryTrack`, pure). Hidden only after HIDE_AFTER_RESULTS consecutive blocked
 * answers; shown the moment one answer says some sample passed; once shown, not hidden again for
 * SHOW_HOLD_FRAMES frames. A player that leaves the frustum, is followed in first person, is not
 * drawn, sits within NEAR_CAMERA of the camera (or its box holds the camera), or jumps farther than
 * TELEPORT_DISTANCE in a frame, is reset to visible and its pending answer ignored (the track's
 * epoch). `resetAll` (a seek, a camera cut, a view-mode/followed-player/view change, a free camera
 * moving or settling after it stops, the flag turning on, a context loss) does that for everyone;
 * `decideReset` is the pure decision behind the explicit cases (`beginFrame`'s own distance/turn
 * check is the backstop under it). A hidden player's box is still drawn and asked every frame its
 * answer is in: that is how it is seen again.
 *
 * THE BOX. Axis-aligned in the world: from the feet minus BOX_BELOW to HEAD_TOP plus BOX_ABOVE,
 * BOX_HALF_WIDTH around the body's axis, grown to hold the right hand and the held weapon's far
 * end, then inflated on every side by BOX_MARGIN plus MOTION_LEAD times the player's and the
 * camera's displacement since the previous frame (per axis): the answer comes late, so the box
 * sees a player coming out from behind a wall a few frames early.
 *
 * No allocation per frame in steady state: one proxy, one query and one track per player, made the
 * first time the player is tested and kept.
 */
import * as THREE from 'three'

import { BODY_CENTER, HEAD_TOP } from './body3d'
import { PROBE_RENDER_ORDER } from './highlightMeter3d'

/** The layer of the query boxes (0 to 2 and 9, 10 are taken, 3 to 8 reserved; see the file header). */
export const PLAYER_QUERY_LAYER = 11
/** The boxes' render order: just after the highlight meter's probe, before every real transparent object. */
export const QUERY_RENDER_ORDER = PROBE_RENDER_ORDER + 1
/** The proxies' name (a debug read of the scene). */
export const QUERY_PROXY_NAME = 'player-query-box'

/** Consecutive blocked answers before a player is hidden. */
export const HIDE_AFTER_RESULTS = 4
/** Once a hidden player shows, it is not hidden again for this many frames (no flicker at a wall's edge). */
export const SHOW_HOLD_FRAMES = 30
/** The box's half width around the body's axis (u): the arms and a held weapon close to the body. */
export const BOX_HALF_WIDTH = 0.45
/** How far below the feet the box starts (u). */
export const BOX_BELOW = 0.05
/** How far above the top of the head the box ends (u). */
export const BOX_ABOVE = 0.1
/** The fixed inflation on every side (u). */
export const BOX_MARGIN = 0.1
/** The inflation per unit of displacement since the previous frame: about three frames of lead. */
export const MOTION_LEAD = 3
/** A player whose center is nearer the camera than this (u) is visible without a query. */
export const NEAR_CAMERA = 1
/** A player that moved farther than this in a frame (a respawn, a teleport) starts over visible. */
export const TELEPORT_DISTANCE = 2
/** A camera that moved farther than this (u) in a frame is a cut: everyone starts over visible. */
export const CUT_DISTANCE = 2
/** A camera that turned more than this (degrees) in a frame is a cut. */
export const CUT_TURN_DEGREES = 30
/**
 * A forward film-time step larger than this (ms) between two frames cannot come from continuous
 * playback and is a seek: everyone starts over visible. Any BACKWARD step, of any size, is also a
 * seek (continuous playback never runs the film backward). The fastest playback multiplier is 4
 * (`SPEED_MULTIPLIERS` in `useReplaySettings.ts`); even a dropped-to-20-fps render frame (50 ms)
 * advances the film by 50 * 4 = 200 ms, so FORWARD_SEEK_MS gives that headroom (1.5x) and never
 * drops below FORWARD_SEEK_FLOOR_MS.
 */
export const FORWARD_SEEK_FLOOR_MS = 250
export const FORWARD_SEEK_MS = 300

/** Frames a free (not player-attached) camera keeps every player visible for after it stops
 *  moving: it may have crossed a wall while moving, so hiding needs a fresh set of blocked
 *  answers before it resumes. */
export const FREE_CAMERA_SETTLE_FRAMES = 10
/** A camera displacement below this (u, squared internally) counts as "did not move" (float noise). */
export const FREE_CAMERA_MOVE_EPSILON = 1e-4

const CUT_TURN_COS = Math.cos((CUT_TURN_DEGREES * Math.PI) / 180)

/** The reasons `beginFrame`'s reset decision can give (also published on `window.__it3dOcclusion.lastReset`). */
export type ResetReason = 'seek' | 'cut' | 'mode' | 'pov' | 'view' | 'free-camera' | 'context'

/** The state `decideReset` compares frame to frame (opaque strings: this module never interprets them). */
export interface ResetFrameState {
  /** The view mode (e.g. 'fp', 'tp', 'free', 'orbit'). */
  mode: string
  /** The drawing view (e.g. '3d', 'top'). */
  view: string
  /** The followed player's xuid, or null in a free view. */
  povXuid: string | null
  /** The film time (ms, doc time) shown this frame. */
  filmMs: number
}

/**
 * decideReset — pure. Compares the previous frame's `ResetFrameState` to this frame's and returns
 * why every player must start over visible, or null to keep going. `cameraMoved` is whether the
 * camera's position changed (beyond FREE_CAMERA_MOVE_EPSILON) since the previous frame; `attached`
 * is true when the camera is locked to a player's own eyes (first or third person: nothing
 * between the camera and the world can change without the player itself moving, already covered
 * by the per-player TELEPORT_DISTANCE reset and the normal query latency); `framesSinceFreeCameraMoved`
 * is how many frames a free (not attached) camera has been still (0 on the frame it last moved,
 * Infinity while attached or before it has ever moved). A free camera resets while moving and for
 * FREE_CAMERA_SETTLE_FRAMES after, because it may have crossed a wall no player tracked.
 */
export function decideReset(
  prev: ResetFrameState,
  curr: ResetFrameState,
  cameraMoved: boolean,
  attached: boolean,
  framesSinceFreeCameraMoved: number,
): ResetReason | null {
  if (curr.mode !== prev.mode) return 'mode'
  if (curr.view !== prev.view) return 'view'
  if (curr.povXuid !== prev.povXuid) return 'pov'
  if (Number.isFinite(curr.filmMs) && Number.isFinite(prev.filmMs)) {
    const delta = curr.filmMs - prev.filmMs
    if (delta < 0 || delta > FORWARD_SEEK_MS) return 'seek'
  }
  if (!attached && (cameraMoved || framesSinceFreeCameraMoved <= FREE_CAMERA_SETTLE_FRAMES)) return 'free-camera'
  return null
}

/**
 * QueryTrack — one player's state from its answers (pure, no GL). `result` feeds an answer,
 * `tick` runs once per frame after the frame's answers are in and returns whether the player is
 * hidden, `reset` starts over from visible and ignores every answer asked before it.
 */
export class QueryTrack {
  /** Consecutive blocked answers. */
  blocked = 0
  hidden = false
  /** Frames left during which the player may not be hidden again (it showed). */
  hold = 0
  /** Bumped by `reset`: an answer asked under an older epoch is ignored. */
  epoch = 0

  /** result: an answer asked under `epoch`; `passed` is some sample passed (visible now). */
  result(passed: boolean, epoch: number): void {
    if (epoch !== this.epoch) return
    if (!passed) {
      this.blocked++
      return
    }
    this.blocked = 0
    if (this.hidden) {
      this.hidden = false
      this.hold = SHOW_HOLD_FRAMES
    }
  }

  /** tick: the frame's step (the show-hold counts down); returns whether the player is hidden. */
  tick(): boolean {
    if (this.hold > 0) this.hold--
    if (!this.hidden && this.blocked >= HIDE_AFTER_RESULTS && this.hold === 0) this.hidden = true
    return this.hidden
  }

  reset(): void {
    this.blocked = 0
    this.hidden = false
    this.hold = 0
    this.epoch++
  }
}

/**
 * playerBox writes the box of a player whose body center (the avatar group's position) is `center`
 * into `out`: feet minus BOX_BELOW to HEAD_TOP plus BOX_ABOVE, BOX_HALF_WIDTH around the axis.
 */
export function playerBox(center: THREE.Vector3, out: THREE.Box3): THREE.Box3 {
  const feet = center.y - BODY_CENTER
  out.min.set(center.x - BOX_HALF_WIDTH, feet - BOX_BELOW, center.z - BOX_HALF_WIDTH)
  out.max.set(center.x + BOX_HALF_WIDTH, feet + HEAD_TOP + BOX_ABOVE, center.z + BOX_HALF_WIDTH)
  return out
}

/**
 * inflateBox grows `box` on every side by BOX_MARGIN plus MOTION_LEAD times `motion` (per axis, the
 * magnitude of the displacement since the previous frame: the player's and the camera's summed).
 */
export function inflateBox(box: THREE.Box3, motion: THREE.Vector3): THREE.Box3 {
  const x = BOX_MARGIN + MOTION_LEAD * Math.abs(motion.x)
  const y = BOX_MARGIN + MOTION_LEAD * Math.abs(motion.y)
  const z = BOX_MARGIN + MOTION_LEAD * Math.abs(motion.z)
  box.min.x -= x; box.min.y -= y; box.min.z -= z
  box.max.x += x; box.max.y += y; box.max.z += z
  return box
}

/**
 * makeQueryMaterial: draws nothing (no color, no depth, no stencil write), depth-tested, both
 * sides in one draw, transparent so three draws it after its opaque list.
 */
export function makeQueryMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    transparent: true,
    fog: false,
    toneMapped: false,
  })
  m.stencilWrite = false
  m.forceSinglePass = true
  return m
}

/** makeQueryProxy: one player's box mesh (unit box scaled and placed by its matrix, set directly). */
export function makeQueryProxy(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = QUERY_PROXY_NAME
  mesh.layers.set(PLAYER_QUERY_LAYER)
  mesh.renderOrder = QUERY_RENDER_ORDER
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.matrixWorldAutoUpdate = false
  mesh.raycast = () => {}
  mesh.userData.noOutline = true
  mesh.visible = false
  return mesh
}

/** The occlusion query operations the book needs (WebGL2's, or a test's stand-in). */
export interface OcclusionQueryOps<Q> {
  /** A new query, or null when none can be made. */
  create(): Q | null
  begin(q: Q): void
  end(): void
  available(q: Q): boolean
  /** Some sample passed; asked only once `available` said yes. */
  passed(q: Q): boolean
  remove(q: Q): void
  /** The context is lost (every query made before is gone). */
  lost(): boolean
}

/** glOcclusionOps: the renderer's WebGL2 occlusion queries, or null on a WebGL1 or stand-in renderer. */
export function glOcclusionOps(renderer: THREE.WebGLRenderer): OcclusionQueryOps<WebGLQuery> | null {
  const ctx = typeof renderer.getContext === 'function' ? renderer.getContext() : null
  const gl = ctx && 'createQuery' in ctx ? (ctx as WebGL2RenderingContext) : null
  if (!gl) return null
  return {
    create: () => gl.createQuery(),
    begin: (q) => gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, q),
    end: () => gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE),
    available: (q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) as boolean,
    passed: (q) => !!gl.getQueryParameter(q, gl.QUERY_RESULT),
    remove: (q) => gl.deleteQuery(q),
    lost: () => gl.isContextLost(),
  }
}

/** One player's proxy, query and track. */
interface Proxy<Q> {
  readonly mesh: THREE.Mesh
  readonly track: QueryTrack
  query: Q | null
  /** The query holds an answer not read yet. */
  inFlight: boolean
  /** The query was begun on this proxy's draw and not ended yet. */
  active: boolean
  /** Drawn and asked on this frame's scene pass. */
  armed: boolean
  issuedFrame: number
  issuedEpoch: number
  /** The frame this player was last handled (`player` or `skip`). */
  seenFrame: number
  /** The body center at `prevFrame`. */
  readonly prev: THREE.Vector3
  prevFrame: number
}

/** `beginFrame`'s state input: the view mode/view/followed player, and whether the camera is
 *  attached to a player this frame (see `decideReset`). */
export interface BeginFrameState {
  mode: string
  view: string
  povXuid: string | null
  attached: boolean
}

/** A stable player-attached camera: a caller that never passes a state to `beginFrame` sees no
 *  mode/view/pov change and never trips the free-camera rule, matching the book's old behavior. */
const DEFAULT_BEGIN_FRAME_STATE: BeginFrameState = { mode: 'fp', view: '3d', povXuid: null, attached: true }

const scratchBox = new THREE.Box3()
const scratchMotion = new THREE.Vector3()
const scratchForward = new THREE.Vector3()

/**
 * PlayerQueries — the boxes, their queries and the players' tracks. Per frame: `beginFrame` (reads
 * the answers in, detects a seek or a cut), then `player` or `skip` for each player, then
 * `endFrame`; the scene pass then draws the armed boxes. With null `ops` (no WebGL2) it asks
 * nothing and calls no one hidden.
 */
export class PlayerQueries<Q> {
  readonly root = new THREE.Object3D()
  /** Boxes armed for this frame's scene pass (the queries it issues). */
  armed = 0
  /** Answers read this frame, and of them the blocked ones. */
  read = 0
  blockedRead = 0
  /** Frames between asking and reading, for the last answer read. */
  latency = 0
  private readonly ops: OcclusionQueryOps<Q> | null
  private readonly proxies = new Map<string, Proxy<Q>>()
  /** The proxies in creation order: iterated without an iterator object. */
  private readonly list: Proxy<Q>[] = []
  private readonly geometry = new THREE.BoxGeometry(1, 1, 1)
  private readonly material = makeQueryMaterial()
  private frame = 0
  private wasLost = false
  private readonly eye = new THREE.Vector3()
  private readonly prevEye = new THREE.Vector3()
  private readonly cameraMotion = new THREE.Vector3()
  private readonly forward = new THREE.Vector3()
  private hasPrevCamera = false
  /** The previous frame's mode/view/pov/filmMs (null on the first frame: nothing to compare). */
  private prevState: ResetFrameState | null = null
  /** Frames since a free (not attached) camera last moved; Infinity while attached or never moved free. */
  private freeCameraIdleFrames = Infinity
  /** Resets since this instance was made (the flag turning on makes a fresh one). */
  resets = 0
  /** Why the last reset happened, or null before any. */
  lastReset: ResetReason | null = null

  constructor(ops: OcclusionQueryOps<Q> | null) {
    this.ops = ops
    this.root.name = 'player-query-root'
  }

  /** The frame number (`beginFrame` counts them). */
  get frameNumber(): number {
    return this.frame
  }

  /**
   * beginFrame: the frame's start, with the camera as placed for it (world matrix up to date),
   * the film time it shows, and `state` (the view mode/view/followed player, and whether the
   * camera is attached to a player this frame: see `decideReset`). A context loss, a camera cut
   * (moved more than CUT_DISTANCE or turned more than CUT_TURN_DEGREES: the backstop, kept under
   * the explicit checks) or whatever `decideReset` finds (a mode, view or pov change, a film-time
   * seek, or a free camera that moved or has not yet settled) resets everyone; then every pending
   * answer that is in is read, without waiting. `state` defaults to a stable player-attached
   * camera, so a caller that never passes it (every test that predates this state) behaves exactly
   * as before: no mode/view/pov change is ever seen, and the free-camera rule never fires.
   */
  beginFrame(camera: THREE.Camera, filmMs: number, state: BeginFrameState = DEFAULT_BEGIN_FRAME_STATE): void {
    this.frame++
    this.armed = this.read = this.blockedRead = 0
    const ops = this.ops
    // A query begun and never ended (a draw that threw): end it, it is not read.
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i]
      if (p.active) {
        ops?.end()
        p.active = false
        p.inFlight = false
      }
      p.armed = false
      p.mesh.visible = false
    }
    if (ops && ops.lost()) {
      if (!this.wasLost) this.resetAll('context')
      this.wasLost = true
      return
    }
    if (this.wasLost) {
      // The queries made before the loss died with the context: drop them, make new ones.
      this.wasLost = false
      for (let i = 0; i < this.list.length; i++) {
        this.list[i].query = null
        this.list[i].inFlight = false
      }
      this.resetAll('context')
    }
    const eye = this.eye.setFromMatrixPosition(camera.matrixWorld)
    const forward = scratchForward.setFromMatrixColumn(camera.matrixWorld, 2).normalize().negate()
    let moveSq = 0
    let cut = false
    if (this.hasPrevCamera) {
      this.cameraMotion.copy(eye).sub(this.prevEye)
      moveSq = this.cameraMotion.lengthSq()
      cut = moveSq > CUT_DISTANCE * CUT_DISTANCE || forward.dot(this.forward) < CUT_TURN_COS
    } else this.cameraMotion.set(0, 0, 0)
    // The free-camera settle counter: tracked every frame, attached or not, so it is correct the
    // moment the camera becomes free (no stale "just moved" from a previous free spell).
    const moved = moveSq > FREE_CAMERA_MOVE_EPSILON * FREE_CAMERA_MOVE_EPSILON
    if (!state.attached) this.freeCameraIdleFrames = moved ? 0 : this.freeCameraIdleFrames + 1
    else this.freeCameraIdleFrames = Infinity
    const curr: ResetFrameState = { mode: state.mode, view: state.view, povXuid: state.povXuid, filmMs }
    let reason: ResetReason | null = cut ? 'cut' : null
    if (!reason && this.prevState) reason = decideReset(this.prevState, curr, moved, state.attached, this.freeCameraIdleFrames)
    this.prevState = curr
    this.prevEye.copy(eye)
    this.forward.copy(forward)
    this.hasPrevCamera = true
    if (reason) {
      this.resetAll(reason)
      this.cameraMotion.set(0, 0, 0)
    }
    if (!ops) return
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i]
      if (!p.inFlight || !p.query || !ops.available(p.query)) continue
      p.inFlight = false
      const passed = ops.passed(p.query)
      this.read++
      this.latency = this.frame - p.issuedFrame
      if (p.issuedEpoch !== p.track.epoch) continue // asked before a reset: ignored
      if (!passed) this.blockedRead++
      p.track.result(passed, p.issuedEpoch)
    }
  }

  /**
   * player: the frame's test of player `key`, whose body center is `center` (world), with what
   * sticks out of the body (`hand`, `far`: world points, or null). Arms its box for this frame's
   * scene pass when no answer is pending; returns whether the player is hidden this frame.
   */
  player(key: string, center: THREE.Vector3, hand: THREE.Vector3 | null, far: THREE.Vector3 | null): boolean {
    const p = this.proxyOf(key)
    p.seenFrame = this.frame
    const motion = scratchMotion.set(0, 0, 0)
    if (p.prevFrame === this.frame - 1) motion.copy(center).sub(p.prev)
    p.prev.copy(center)
    p.prevFrame = this.frame
    if (motion.lengthSq() > TELEPORT_DISTANCE * TELEPORT_DISTANCE) {
      p.track.reset()
      motion.set(0, 0, 0)
    }
    const box = playerBox(center, scratchBox)
    if (hand) box.expandByPoint(hand)
    if (far) box.expandByPoint(far)
    motion.set(Math.abs(motion.x) + Math.abs(this.cameraMotion.x), Math.abs(motion.y) + Math.abs(this.cameraMotion.y), Math.abs(motion.z) + Math.abs(this.cameraMotion.z))
    inflateBox(box, motion)
    // The camera at (or inside) the player: nothing can stand between them.
    if (center.distanceToSquared(this.eye) < NEAR_CAMERA * NEAR_CAMERA || box.containsPoint(this.eye)) {
      p.track.reset()
      return false
    }
    const hidden = p.track.tick()
    if (this.ops && !this.wasLost && !p.inFlight) {
      const m = p.mesh
      m.matrix.makeScale(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z)
      m.matrix.setPosition((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2)
      m.matrixWorld.copy(m.matrix)
      m.visible = true
      p.armed = true
      this.armed++
    }
    return hidden
  }

  /** skip: player `key` is not tested this frame (out of the frustum, followed in first person, not drawn): visible, pending answer ignored. */
  skip(key: string): void {
    const p = this.proxies.get(key)
    if (!p) return
    p.seenFrame = this.frame
    p.track.reset()
  }

  /** endFrame: a player neither tested nor skipped this frame (gone) starts over visible. */
  endFrame(): void {
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i]
      if (p.seenFrame === this.frame) continue
      if (p.armed) this.armed--
      p.armed = false
      p.mesh.visible = false
      p.track.reset()
    }
  }

  /**
   * resetAll: everyone visible, every pending answer ignored (a seek, a cut, a mode/view/pov
   * change, a free camera, a context loss). `reason`, when given, counts toward `resets` and is
   * published as `lastReset`; callers that reset for a reason outside this book's own tracking
   * (tests, `idle`) may omit it.
   */
  resetAll(reason?: ResetReason): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].track.reset()
    if (reason) {
      this.resets++
      this.lastReset = reason
    }
  }

  /** idle: a frame with no test (the top-down view): no box draws, everyone starts over visible. */
  idle(): void {
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i]
      p.armed = false
      p.mesh.visible = false
    }
    this.resetAll()
    this.hasPrevCamera = false
    this.prevState = null
    this.freeCameraIdleFrames = Infinity
  }

  /** hidden: whether player `key`'s track calls it hidden (tests and debug). */
  isHidden(key: string): boolean {
    return this.proxies.get(key)?.track.hidden ?? false
  }

  /** The proxy mesh of player `key` (tests and debug). */
  proxyMesh(key: string): THREE.Mesh | null {
    return this.proxies.get(key)?.mesh ?? null
  }

  /** dispose deletes every query and the proxies; the root leaves its parent. */
  dispose(): void {
    const ops = this.ops
    for (const p of this.list) {
      if (p.active) ops?.end()
      if (p.query && ops && !ops.lost()) ops.remove(p.query)
      p.query = null
      p.inFlight = p.active = p.armed = false
      p.mesh.removeFromParent()
    }
    this.list.length = 0
    this.proxies.clear()
    this.geometry.dispose()
    this.material.dispose()
    this.root.removeFromParent()
  }

  private proxyOf(key: string): Proxy<Q> {
    let p = this.proxies.get(key)
    if (p) return p
    const mesh = makeQueryProxy(this.geometry, this.material)
    const proxy: Proxy<Q> = {
      mesh, track: new QueryTrack(), query: null, inFlight: false, active: false, armed: false,
      issuedFrame: 0, issuedEpoch: 0, seenFrame: 0, prev: new THREE.Vector3(), prevFrame: -1,
    }
    mesh.onBeforeRender = () => this.beginQuery(proxy)
    mesh.onAfterRender = () => this.endQuery(proxy)
    p = proxy
    this.proxies.set(key, p)
    this.list.push(p)
    this.root.add(mesh)
    return p
  }

  private beginQuery(p: Proxy<Q>): void {
    const ops = this.ops
    if (!ops || !p.armed || p.inFlight || p.active) return
    if (!p.query) p.query = ops.create()
    if (!p.query) return
    ops.begin(p.query)
    p.active = true
  }

  private endQuery(p: Proxy<Q>): void {
    // Drawn once: hidden until armed again, so no later render of the frame draws it.
    p.mesh.visible = false
    p.armed = false
    if (!p.active) return
    this.ops?.end()
    p.active = false
    p.inFlight = true
    p.issuedFrame = this.frame
    p.issuedEpoch = p.track.epoch
  }
}
