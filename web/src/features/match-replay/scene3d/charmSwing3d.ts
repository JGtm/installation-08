// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * charmSwing3d.ts — A WEAPON CHARM HANGS AND SWINGS from the weapon's "charm" marker.
 *
 * The game swings a charm with physics, not an animation (CONFIRMED with libtool, 2026-12-06):
 * - the charm's `jmad` (War Hero c38e28c8; also df172f2c, 64740b44) holds a skeleton and no
 *   animation;
 * - its `phmo` (War Hero 60512f87; also e91d5b8e, 0e6f819e, 8ccba4b3, 352934ab) is a three-node
 *   chain: node 0 the root at the marker (keyed to the weapon), node 1 a link (mass 0.083),
 *   node 2 the charm (mass 2.417);
 * - a limited hinge joins node 1 to node 0 about Halo x (limits -70..110 degrees), with a capped
 *   friction row;
 * - a ragdoll joint joins node 2 to node 1 at (0, 0, -0.0057) in node 1 (plane -45..45), driven by
 *   a damped spring motor (k 0.1, max force 0.05).
 *
 * The laws are the Library's (`infinite-library/docs/research/phmo-physics.md` section 8, Library
 * c8152e8d): the world steps at 1/60 with 8 solver substeps (CONFIRMED), so the motor's dt is 1/480;
 * its spring k 0.1 acts exactly and its damper clamps to m_eff/dt. As torques (INFERRED where
 * Havok's solver is assumed):
 * - motor on the charm: -clamp(0.1 (charm - link) + d (charm' - link'), +-0.05), d 0.0029766
 *   about the hinge axis, 0.0017629 across it;
 * - hinge friction on the link: -clamp(0.0029919 link', +-0.01) (viscous, capped);
 * - drag: 0.3 on the link, 0.4 on the charm, as -drag * I * speed.
 * Swing A (on the hinge) is the two-body chain of section 8 (link angle al, charm angle be about
 * the hinge axis). Swing B (across the hinge plane, the charm on the ragdoll pivot) is one angle.
 * Each feels gravity G = 4.1712594 u/s^2 (Halo -z, no world scale) and the pivot's acceleration
 * through the same moments: G sin is generalized to the effective gravity g - a. The weapon's own
 * angular acceleration about the axis adds -(the row's inertia) alpha (the angles are measured in
 * the weapon's turning frame). The War Hero's values serve every charm.
 *
 * The step: the game's, a 1/60 tick of eight 1/480 substeps; the drawn angles are interpolated
 * between the last two ticks.
 *
 * The pose the charm feels: the weapon as drawn. The film frame is fractional
 * (`usePlaybackLoop.ts` adds dt * fps * speed to it) and each player's position, heading and
 * pitch are a C1 cubic through the 30 Hz samples at that fractional frame (`tracks3d.ts`
 * `pointStateAt`), so the drawn pose is interpolated, not held at 30 Hz. What is held: a
 * third-person body's bones on display frames between film ticks (`filmTick3d.ts`, at most 60 Hz;
 * `replayScene3d.placeAvatars` holdAll), so a hand-held weapon's local offset steps at the tick
 * rate while its body moves smoothly. The marker's velocity is low-passed with one film frame as
 * its time constant before it is differentiated, which spreads such a step over the frame.
 *
 * Collision (the charm's own phmo, `CharmCollision`): body 3, a keyframed convex hull on the root
 * node (the marker frame), stands in for the gun, and the self-collision pairs hold {3, 0}, the hull
 * and the charm sphere (libtool phmo 60512f87; the pair enabling contact is INFERRED). After each
 * substep a sphere (its radius plus the hull's convex radius) whose center lies inside every plane
 * by less than that is pushed out along the shallowest plane, the charm and plane angles are solved
 * back from the pushed center (the link held), and each angle's speed into the hull is zeroed.
 * Jordan's Live Fire tour: the charm rests on the gun body and passes through the sight on top,
 * which fits a hull over the body only.
 *
 * Not ported: the ragdoll's twist and cone, the coupling of B into A, the hinge's axis
 * sign per charm (+x on the War Hero, -x on 0e6f819e and 352934ab), centrifugal terms of the
 * weapon's turn. Which world simulates charms (and whether first-person charms simulate at all) is
 * NOT FOUND in the exe (section 8).
 *
 * Nothing new draws: the swing only turns (and moves, about the ragdoll pivot) the compiled copy.
 */
import * as THREE from 'three'
import type { CharmCollision } from './weaponCharm3d'

/** The physics world's gravity, game units/s^2 (Halo -z, no world scale): phmo-physics.md section 3, CONFIRMED. */
export const HALO_GRAVITY = 4.1712594

/** The chain's bodies (phmo 60512f87, phmo-physics.md sections 5 and 8). */
const LINK_MASS = 0.08283855
/** The link's center of mass below the hinge, and its inertia about x. */
const LINK_A = 0.0028322
const LINK_I = 6.233e-6
/** The ragdoll pivot below the hinge (Halo z -0.0057). */
const PIVOT_L1 = 0.0057
const CHARM_MASS = 2.4171505
/** The charm body's center of mass in node 2 (phmo 60512f87 rigid bodies[0], Halo axes). */
const CHARM_COM: [number, number, number] = [-0.0025856355, 0.00015769993, -0.013588373]
/** The charm's center of mass below its pivot, in the hinge plane, and its inertia about its center of mass. */
const CHARM_B = 0.0135884
const CHARM_I = 0.001216

/** Swing A (two-body chain on the hinge): section 8. */
export const HINGE = {
  /** M11 = I_Lx + m_L a^2 + m_C L1^2, M22 = I_C + m_C b^2, M12 = m_C L1 b cos(al - be). */
  m11: LINK_I + LINK_MASS * LINK_A * LINK_A + CHARM_MASS * PIVOT_L1 * PIVOT_L1,
  m22: CHARM_I + CHARM_MASS * CHARM_B * CHARM_B,
  m12: CHARM_MASS * PIVOT_L1 * CHARM_B,
  /** Gravity moments: link (m_L a + m_C L1), charm m_C b. */
  linkMoment: LINK_MASS * LINK_A + CHARM_MASS * PIVOT_L1,
  charmMoment: CHARM_MASS * CHARM_B,
  /** The motor's damper about the hinge axis (m_eff/dt). */
  damper: 0.0029766,
  /** The hinge friction row: -clamp(friction * al', +-frictionCap). */
  friction: 0.0029919,
  frictionCap: 0.01,
  linkDrag: 0.3,
  minDeg: -70,
  maxDeg: 110,
}
/** Swing B (across the plane, charm on the ragdoll pivot): section 8. */
export const PLANE = { inertia: 0.0016785, lever: 0.033434, damper: 0.0017629, limitDeg: 45 }
/** The motor's spring and cap (phmo 60512f87 damped spring motor 0). */
export const MOTOR = { k: 0.1, cap: 0.05 }
/** Angular air drag of the charm body (1/s). */
export const CHARM_ANGULAR_DRAG = 0.4
export const CHARM_HINGE_MIN_DEG = HINGE.minDeg
export const CHARM_HINGE_MAX_DEG = HINGE.maxDeg
export const CHARM_PLANE_LIMIT_DEG = PLANE.limitDeg

/** B's center of mass direction at rest in the link's x-z plane (unit). */
const B_COM_L = Math.hypot(CHARM_COM[0], CHARM_COM[2])
const B_COM_X = CHARM_COM[0] / B_COM_L
const B_COM_Z = CHARM_COM[2] / B_COM_L

/** The world's step (s) and its solver substeps: section 8, CONFIRMED. */
export const PHYSICS_DT = 1 / 60
export const SUBSTEPS = 8
/** Not from the data: a film step longer than this (s) between two drawn frames is a seek: the charms restart at rest. */
const MAX_FILM_STEP = 0.5
/** Not from the data: a marker that moves farther than this in one frame (game units) jumped (a respawn, a seek): the charm restarts at rest. */
const JUMP_DISTANCE = 1

const HINGE_MIN = (HINGE.minDeg * Math.PI) / 180
const HINGE_MAX = (HINGE.maxDeg * Math.PI) / 180
const PLANE_LIMIT = (PLANE.limitDeg * Math.PI) / 180

/** The drive in the charm's rest frame, Halo axes: effective gravity g - a (u/s^2) and the weapon's angular acceleration (rad/s^2). */
export interface CharmDrive {
  gx: number; gy: number; gz: number
  ax: number; ay: number; az: number
}
/** At rest in a still, upright weapon. */
export const STILL_DRIVE: CharmDrive = { gx: 0, gy: 0, gz: -HALO_GRAVITY, ax: 0, ay: 0, az: 0 }

/**
 * The hull the charm sphere collides with, Halo axes in the marker frame: `planes` packed
 * (nx, ny, nz, d) x n, n.p + d <= 0 inside; `radius` the sphere's plus the hull's convex radius;
 * `center` the sphere's center in the charm node (whose origin is the ragdoll pivot).
 */
export interface CharmHull {
  planes: Float64Array
  radius: number
  center: [number, number, number]
}

/**
 * charmHullOf: the swing's hull from the exported `CharmCollision` (GLB axes: halo = (x, -z, y));
 * null when the pair is absent or the bodies are not the root's hull and the charm node's sphere.
 */
export function charmHullOf(c: CharmCollision | null | undefined): CharmHull | null {
  if (!c || !c.pair || c.hullNode !== 0 || c.sphereNode !== 2 || c.planes.length === 0) return null
  const planes = new Float64Array(c.planes.length * 4)
  c.planes.forEach((p, i) => {
    planes[i * 4] = p[0]
    planes[i * 4 + 1] = -p[2]
    planes[i * 4 + 2] = p[1]
    planes[i * 4 + 3] = p[3]
  })
  const s = c.sphereCenter
  return { planes, radius: c.sphereRadius + c.hullRadius, center: [s[0], -s[2], s[1]] }
}

/**
 * hullDepth: for point (x, y, z) (Halo, marker frame), the largest n.p + d over the hull's planes
 * (negative inside) and that plane's index, into `out` [depth, index].
 */
export function hullDepth(h: CharmHull, x: number, y: number, z: number, out: [number, number]): void {
  const pl = h.planes
  let best = -Infinity, at = 0
  for (let i = 0; i < pl.length; i += 4) {
    const dist = pl[i] * x + pl[i + 1] * y + pl[i + 2] * z + pl[i + 3]
    if (dist > best) { best = dist; at = i / 4 }
  }
  out[0] = best
  out[1] = at
}

/** The ragdoll pivot in the link (Halo z), as below. */
const PIVOT_Z = -0.0057
const depthOut: [number, number] = [0, 0]

const clamp = (x: number, c: number) => Math.max(-c, Math.min(c, x))

/**
 * motorTorque: the ragdoll motor's torque on the charm for the charm's angle and speed relative to
 * the link (`rel`, `relSpeed`) with damper `d` (section 8): -clamp(k rel + d relSpeed, +-0.05).
 */
export function motorTorque(rel: number, relSpeed: number, d: number): number {
  return -clamp(MOTOR.k * rel + d * relSpeed, MOTOR.cap)
}

/** gravityAbout: (c x g)_x for a center of mass hanging at angle `a` about Halo x (c = (0, sin a, -cos a)); -G sin a under plain gravity. */
function gravityAbout(a: number, gy: number, gz: number): number {
  return Math.sin(a) * gz + Math.cos(a) * gy
}

/**
 * One charm's swings: A's link angle `link` and charm angle `hinge` about the hinge (radians, 0
 * hanging, positive toward Halo +y) and B's `plane` (radians, 0 the motor's rest, positive turning
 * Halo -z toward -x), with their speeds, stepped on the game's tick; the `drawn*` angles are
 * interpolated between the last two ticks.
 */
export class CharmPendulum {
  link = 0
  linkSpeed = 0
  hinge = 0
  hingeSpeed = 0
  plane = 0
  planeSpeed = 0
  drawnLink = 0
  drawnHinge = 0
  drawnPlane = 0
  /** What the charm sphere collides with (null: nothing). */
  hull: CharmHull | null = null
  private prev = [0, 0, 0]
  private carry = 0

  reset(hinge = 0, plane = 0): void {
    this.link = this.hinge = this.drawnLink = this.drawnHinge = hinge
    this.plane = this.drawnPlane = plane
    this.prev = [hinge, hinge, plane]
    this.linkSpeed = this.hingeSpeed = this.planeSpeed = 0
    this.carry = 0
  }

  /** step advances `dt` seconds under `drive` (held over the step). */
  step(dt: number, drive: CharmDrive): void {
    if (!(dt > 0)) return
    this.carry += Math.min(dt, MAX_FILM_STEP)
    while (this.carry >= PHYSICS_DT) {
      this.prev = [this.link, this.hinge, this.plane]
      this.tick(drive)
      this.carry -= PHYSICS_DT
    }
    const f = this.carry / PHYSICS_DT
    this.drawnLink = this.prev[0] + (this.link - this.prev[0]) * f
    this.drawnHinge = this.prev[1] + (this.hinge - this.prev[1]) * f
    this.drawnPlane = this.prev[2] + (this.plane - this.prev[2]) * f
  }

  /** tick: one world step, its substeps integrated semi-implicitly. */
  tick(d: CharmDrive): void {
    const h = PHYSICS_DT / SUBSTEPS
    for (let i = 0; i < SUBSTEPS; i++) this.substep(h, d)
  }

  substep(h: number, d: CharmDrive): void {
    // A: the two-body chain (section 8), al the link, be the charm.
    const al = this.link, be = this.hinge, wa = this.linkSpeed, wb = this.hingeSpeed
    const c = Math.cos(al - be), s = Math.sin(al - be)
    const m12 = HINGE.m12 * c
    const tm = motorTorque(be - al, wb - wa, HINGE.damper)
    const fric = clamp(HINGE.friction * wa, HINGE.frictionCap)
    const qa = HINGE.linkMoment * gravityAbout(al, d.gy, d.gz) - HINGE.m12 * s * wb * wb - tm - fric
      - HINGE.linkDrag * (LINK_I + LINK_MASS * LINK_A * LINK_A) * wa - (HINGE.m11 + m12) * d.ax
    const qb = HINGE.charmMoment * gravityAbout(be, d.gy, d.gz) + HINGE.m12 * s * wa * wa + tm
      - CHARM_ANGULAR_DRAG * HINGE.m22 * wb - (m12 + HINGE.m22) * d.ax
    const det = HINGE.m11 * HINGE.m22 - m12 * m12
    let na = wa + ((HINGE.m22 * qa - m12 * qb) / det) * h
    const nb = wb + ((HINGE.m11 * qb - m12 * qa) / det) * h
    let la = al + na * h
    if (la < HINGE_MIN) { la = HINGE_MIN; if (na < 0) na = 0 }
    if (la > HINGE_MAX) { la = HINGE_MAX; if (na > 0) na = 0 }
    this.link = la
    this.linkSpeed = na
    this.hingeSpeed = nb
    this.hinge = be + nb * h

    // B: about the link's Halo y; the drive in the link frame (turned by -link about x).
    const cs = Math.cos(la), sn = Math.sin(la)
    const lgx = d.gx
    const lgz = -sn * d.gy + cs * d.gz
    const lay = cs * d.ay + sn * d.az
    const ph = this.plane, v = this.planeSpeed
    const bx = B_COM_X * Math.cos(ph) + B_COM_Z * Math.sin(ph)
    const bz = -B_COM_X * Math.sin(ph) + B_COM_Z * Math.cos(ph)
    // (c x g)_y = c_z g_x - c_x g_z.
    const tauB = PLANE.lever * (bz * lgx - bx * lgz) + motorTorque(ph, v, PLANE.damper)
      - CHARM_ANGULAR_DRAG * PLANE.inertia * v - PLANE.inertia * lay
    let nv = v + (tauB / PLANE.inertia) * h
    let p = ph + nv * h
    if (p < -PLANE_LIMIT) { p = -PLANE_LIMIT; if (nv < 0) nv = 0 }
    if (p > PLANE_LIMIT) { p = PLANE_LIMIT; if (nv > 0) nv = 0 }
    this.plane = p
    this.planeSpeed = nv
    if (this.hull) this.collide(this.hull)
  }

  /**
   * sphereCenter: the charm sphere's center (Halo, marker frame) for the current angles, into `out`:
   * Rx(link) pivot + Rx(hinge) Ry(plane) center.
   */
  sphereCenter(h: CharmHull, out: [number, number, number]): void {
    const [cx, cy, cz] = h.center
    const cp = Math.cos(this.plane), sp = Math.sin(this.plane)
    const ux = cx * cp + cz * sp, uy = cy, uz = -cx * sp + cz * cp
    const ch = Math.cos(this.hinge), sh = Math.sin(this.hinge)
    const cl = Math.cos(this.link), sl = Math.sin(this.link)
    out[0] = ux
    out[1] = -sl * PIVOT_Z + ch * uy - sh * uz
    out[2] = cl * PIVOT_Z + sh * uy + ch * uz
  }

  /**
   * collide: a sphere center inside the hull's rounded body (deepest separation below the radius)
   * is pushed out along that plane's normal; the charm (hinge) and plane angles are solved back from
   * the pushed center about the pivot the link carries, and each angle's speed into the hull is zeroed.
   */
  private collide(h: CharmHull): void {
    const c = centerTmp
    this.sphereCenter(h, c)
    hullDepth(h, c[0], c[1], c[2], depthOut)
    const push = h.radius - depthOut[0]
    if (!(push > 0)) return
    const i = depthOut[1] * 4
    const pl = h.planes
    // The pushed center, relative to the pivot (Rx(link) (0, 0, PIVOT_Z)).
    const cl = Math.cos(this.link), sl = Math.sin(this.link)
    let qx = c[0] + pl[i] * push
    let qy = c[1] + pl[i + 1] * push + sl * PIVOT_Z
    let qz = c[2] + pl[i + 2] * push - cl * PIVOT_Z
    // Keep the sphere's distance from the pivot (a rigid charm turns, it does not stretch).
    const [cx, cy, cz] = h.center
    const len = Math.hypot(cx, cy, cz)
    const ql = Math.hypot(qx, qy, qz)
    if (!(ql > 1e-12) || !(len > 0)) return
    qx *= len / ql; qy *= len / ql; qz *= len / ql
    // Plane: Ry(plane) center keeps x = cx cos p + cz sin p = R cos(p - phi); take the root nearest the current angle.
    const r = Math.hypot(cx, cz)
    const phi = Math.atan2(cz, cx)
    const a = Math.acos(Math.max(-1, Math.min(1, qx / r)))
    const p1 = phi + a, p2 = phi - a
    const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x))
    let np = Math.abs(wrap(p1 - this.plane)) <= Math.abs(wrap(p2 - this.plane)) ? this.plane + wrap(p1 - this.plane) : this.plane + wrap(p2 - this.plane)
    np = Math.max(-PLANE_LIMIT, Math.min(PLANE_LIMIT, np))
    // Hinge: Rx(hinge) turns (uy, uz) to (qy, qz).
    const uy = cy, uz = -cx * Math.sin(np) + cz * Math.cos(np)
    const nh = this.hinge + wrap(Math.atan2(qz, qy) - Math.atan2(uz, uy) - this.hinge)
    const dh = nh - this.hinge, dp = np - this.plane
    // A speed against the correction moves into the hull.
    if (this.hingeSpeed * dh < 0) this.hingeSpeed = 0
    if (this.planeSpeed * dp < 0) this.planeSpeed = 0
    this.hinge = nh
    this.plane = np
  }
}
const centerTmp: [number, number, number] = [0, 0, 0]

/** The ragdoll pivot in charm model space (GLB axes: gltf(x, y, z) = halo(x, z, -y)). */
const PIVOT_B = new THREE.Vector3(0, -PIVOT_L1, 0)
/** The hinge axis (Halo x = GLB x) and B's axis (Halo y = GLB -z). */
const AXIS_A = new THREE.Vector3(1, 0, 0)
const AXIS_B = new THREE.Vector3(0, 0, -1)

/**
 * turnOf: the charm's turn from its rest frame for link angle `link`, charm angle `hinge` and
 * `plane` (into `q`), and the copy origin's offset (into `off`, unscaled). The charm turns about
 * its pivot, which the link carries.
 */
export function turnOf(link: number, hinge: number, plane: number, q: THREE.Quaternion, off: THREE.Vector3): void {
  const ql = new THREE.Quaternion().setFromAxisAngle(AXIS_A, link)
  const qa = new THREE.Quaternion().setFromAxisAngle(AXIS_A, hinge)
  const qb = new THREE.Quaternion().setFromAxisAngle(AXIS_B, plane)
  q.copy(qa).multiply(qb)
  // A point p goes to ql pB + q (p - pB): the origin moves by ql pB - q pB.
  off.copy(PIVOT_B).applyQuaternion(ql).sub(PIVOT_B.clone().applyQuaternion(q))
}


interface Swing {
  pendulum: CharmPendulum
  rest: THREE.Quaternion
  restPos: THREE.Vector3
  /** The marker's last world position and orientation, and its low-passed velocities (world). */
  lastPos: THREE.Vector3
  lastQuat: THREE.Quaternion
  vel: THREE.Vector3
  spin: THREE.Vector3
  /** Frames seen since the restart: 0 none, 1 a position, 2+ a velocity. */
  seen: number
  /** Shown at the previous step: a charm shown again restarts at rest. */
  shown: boolean
  /** A skinned charm's link and charm bones (skeleton order root, link, charm: mode 1d08c5bb's nodes) and their rest rotations; null for a rigid charm. */
  bones: { link: THREE.Bone; charm: THREE.Bone; linkRest: THREE.Quaternion; charmRest: THREE.Quaternion } | null
}

const swings = new WeakMap<THREE.Object3D, Swing>()

/**
 * swingCharm makes charm copy `copy` swing from where it hangs now: its current position and
 * rotation (the marker frame in its parent) become the rest frame, and the pendulums restart at
 * rest. Call it each time the copy is (re)hung. `stepCharmSwings` (the scene's frame) then turns
 * it while it shows, wherever it hangs (third person, first person). Not a matrix hook: the app's
 * matrix walk (`matrixWalk3d.updateVisibleMatrices`) never calls an object's `updateMatrixWorld`.
 */
export function swingCharm(copy: THREE.Object3D, collision: CharmCollision | null = null): void {
  let s = swings.get(copy)
  if (!s) {
    s = {
      pendulum: new CharmPendulum(), rest: new THREE.Quaternion(), restPos: new THREE.Vector3(),
      lastPos: new THREE.Vector3(), lastQuat: new THREE.Quaternion(), vel: new THREE.Vector3(), spin: new THREE.Vector3(), seen: 0, shown: false, bones: null,
    }
    swings.set(copy, s)
  }
  s.rest.copy(copy.quaternion)
  s.restPos.copy(copy.position)
  s.bones = charmBones(copy)
  s.pendulum.hull = charmHullOf(collision)
  restart(s)
  s.shown = false
  hung.add(copy)
}

/** charmBones: the link and charm bones of a skinned charm copy (its skeleton holds root, link, charm in the tag's order); null for a rigid one. */
function charmBones(copy: THREE.Object3D): Swing['bones'] {
  let mesh: THREE.SkinnedMesh | null = null
  copy.traverse((o) => { if (!mesh && o instanceof THREE.SkinnedMesh) mesh = o })
  const bones = (mesh as THREE.SkinnedMesh | null)?.skeleton.bones
  if (!bones || bones.length < 3) return null
  return { link: bones[1], charm: bones[2], linkRest: bones[1].quaternion.clone(), charmRest: bones[2].quaternion.clone() }
}

function restart(s: Swing): void {
  s.pendulum.reset()
  s.seen = 0
  s.vel.set(0, 0, 0)
  s.spin.set(0, 0, 0)
}

/**
 * What the last `stepCharmSwings` did, on `window.__it3dCharmSwing` (cheap to read live: no scene
 * walk): `active` the charms stepped (hung and shown), `steps` the calls that advanced film time,
 * `maxAngleDeg` the largest turn from the rest frame among them now, `peakAngleDeg` the largest since
 * the page loaded, `speedDegS` the fastest drawn turn this step (degrees per film second),
 * `linkDeg`/`hingeDeg`/`planeDeg` the first active charm's link, charm and across-plane angles, `dt` the film seconds stepped.
 */
export const charmSwingReadout = { active: 0, steps: 0, maxAngleDeg: 0, peakAngleDeg: 0, speedDegS: 0, linkDeg: 0, hingeDeg: 0, planeDeg: 0, dt: 0, filmSeconds: 0 }
if (typeof window !== 'undefined') (window as unknown as { __it3dCharmSwing?: typeof charmSwingReadout }).__it3dCharmSwing = charmSwingReadout

/** The charm copies `swingCharm` made swing (taken off once they leave the scene graph). */
const hung = new Set<THREE.Object3D>()
let lastFilm: number | null = null

/** shownInScene: `o` and every node above it are visible, up to a root without a parent. */
function shownInScene(o: THREE.Object3D): boolean {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) if (!n.visible) return false
  return true
}

/**
 * stepCharmSwings advances every hung, shown charm to film time `filmSeconds` (the frame the scene
 * is posed at, so playback speed is in it and a paused film steps nothing). Call it once per drawn
 * frame after the weapons and the first-person rig are placed and before the draw's matrix walk,
 * which then carries each copy's new rotation into its world matrix. A step back in film time (a
 * seek) or one past `MAX_FILM_STEP` restarts the charms at rest.
 *
 * `sampleSeconds`: the film's frame period, the time constant the marker's velocities are
 * low-passed with before they are differentiated (see the header). 0: unfiltered.
 */
export function stepCharmSwings(filmSeconds: number, sampleSeconds = 0): void {
  const raw = lastFilm === null ? 0 : filmSeconds - lastFilm
  lastFilm = filmSeconds
  const jump = raw < 0 || raw > MAX_FILM_STEP
  const dt = jump ? 0 : raw
  if (dt > 0) charmSwingReadout.steps++
  charmSwingReadout.dt = dt
  charmSwingReadout.filmSeconds = filmSeconds
  let active = 0
  let maxAngle = 0
  let maxSpeed = 0
  for (const copy of hung) {
    const s = swings.get(copy)
    if (!s || !copy.parent) {
      hung.delete(copy)
      continue
    }
    if (!shownInScene(copy)) {
      s.shown = false
      continue
    }
    if (!s.shown || jump) restart(s)
    s.shown = true
    const p = s.pendulum
    const h0 = p.drawnHinge, b0 = p.drawnPlane
    turnCharm(copy, s, dt, sampleSeconds)
    if (active === 0) {
      charmSwingReadout.linkDeg = (p.drawnLink * 180) / Math.PI
      charmSwingReadout.hingeDeg = (p.drawnHinge * 180) / Math.PI
      charmSwingReadout.planeDeg = (p.drawnPlane * 180) / Math.PI
    }
    active++
    maxAngle = Math.max(maxAngle, Math.hypot(p.drawnHinge, p.drawnPlane))
    if (dt > 0) maxSpeed = Math.max(maxSpeed, Math.hypot(p.drawnHinge - h0, p.drawnPlane - b0) / dt)
  }
  charmSwingReadout.active = active
  charmSwingReadout.maxAngleDeg = (maxAngle * 180) / Math.PI
  charmSwingReadout.peakAngleDeg = Math.max(charmSwingReadout.peakAngleDeg, charmSwingReadout.maxAngleDeg)
  charmSwingReadout.speedDegS = (maxSpeed * 180) / Math.PI
}

const WORLD_GRAVITY = new THREE.Vector3(0, -HALO_GRAVITY, 0)
const tmpPos = new THREE.Vector3()
const tmpQuat = new THREE.Quaternion()
const tmpScale = new THREE.Vector3()
const tmpTurn = new THREE.Quaternion()
const tmpOff = new THREE.Vector3()
const tmpOffQ = new THREE.Quaternion()
const tmpMat = new THREE.Matrix4()
const tmpRestInv = new THREE.Quaternion()
const drive: CharmDrive = { ...STILL_DRIVE }

/** charmHold: `window.__it3dCharmHold === true` holds every charm at its bind pose (read each frame; a look at the rest frame). */
function charmHold(): boolean {
  return typeof window !== 'undefined' && (window as unknown as { __it3dCharmHold?: boolean }).__it3dCharmHold === true
}

function turnCharm(copy: THREE.Object3D, s: Swing, dt: number, sampleSeconds: number): void {
  if (charmHold()) {
    restart(s)
    copy.quaternion.copy(s.rest)
    copy.position.copy(s.restPos)
    if (s.bones) {
      s.bones.link.quaternion.copy(s.bones.linkRest)
      s.bones.charm.quaternion.copy(s.bones.charmRest)
    }
    return
  }
  const parent = copy.parent!
  // The parent's world matrix as placed this frame (the walk has not run yet).
  parent.updateWorldMatrix(true, false)
  parent.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale)
  const placed = s.restPos.clone().applyMatrix4(parent.matrixWorld)
  const frame = tmpQuat.clone().multiply(s.rest) // charm rest frame (GLB axes) to world
  if (s.seen > 0 && placed.distanceTo(s.lastPos) > JUMP_DISTANCE) restart(s)
  const accel = new THREE.Vector3()
  const alpha = new THREE.Vector3()
  if (dt > 0 && s.seen > 0) {
    const v = placed.clone().sub(s.lastPos).divideScalar(dt)
    // The frame's angular velocity (world): the turn from the last frame, as axis * angle / dt.
    const dq = frame.clone().multiply(s.lastQuat.clone().invert())
    if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w)
    const sinHalf = Math.hypot(dq.x, dq.y, dq.z)
    const angle = 2 * Math.atan2(sinHalf, dq.w)
    const w = sinHalf > 1e-12 ? new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar(angle / sinHalf / dt) : new THREE.Vector3()
    if (s.seen === 1) {
      s.vel.copy(v)
      s.spin.copy(w)
    } else {
      const k = sampleSeconds > 0 ? 1 - Math.exp(-dt / sampleSeconds) : 1
      const nv = s.vel.clone().lerp(v, k)
      const nw = s.spin.clone().lerp(w, k)
      accel.subVectors(nv, s.vel).divideScalar(dt)
      alpha.subVectors(nw, s.spin).divideScalar(dt)
      s.vel.copy(nv)
      s.spin.copy(nw)
    }
  }
  if (dt > 0 || s.seen === 0) s.seen++
  s.lastPos.copy(placed)
  s.lastQuat.copy(frame)
  // Into the charm's rest frame, then GLB to Halo axes (halo x = x, y = -z, z = y). Gravity goes
  // through the parent's whole world matrix, not its decomposed rotation: the first-person holder
  // is scaled (s, s, 1) in the camera's frame (firstPersonArms3d.ts `place`), so that matrix is not
  // a rotation once the rig turns under it, and the local direction drawn as world down is M^-1 g.
  const inv = frame.clone().invert()
  const geff = WORLD_GRAVITY.clone().sub(accel)
  const mag = geff.length()
  tmpMat.copy(parent.matrixWorld).setPosition(0, 0, 0).invert()
  const g = geff.applyMatrix4(tmpMat).applyQuaternion(tmpRestInv.copy(s.rest).invert())
  if (g.lengthSq() > 0) g.setLength(mag)
  const al = alpha.applyQuaternion(inv)
  drive.gx = g.x; drive.gy = -g.z; drive.gz = g.y
  drive.ax = al.x; drive.ay = -al.z; drive.az = al.y
  s.pendulum.step(dt, drive)
  const p = s.pendulum
  if (s.bones) {
    // Two pivots: the link bone turns about the hinge (its origin, the marker) by the link angle,
    // the charm bone about the ragdoll pivot (its origin, 0.0057 below) by charm - link, then plane.
    // Bone axes are the model's (GLB): the hinge is x, the across-plane axis -z.
    copy.quaternion.copy(s.rest)
    copy.position.copy(s.restPos)
    s.bones.link.quaternion.copy(s.bones.linkRest).multiply(tmpTurn.setFromAxisAngle(AXIS_A, p.drawnLink))
    s.bones.charm.quaternion.copy(s.bones.charmRest).multiply(tmpTurn.setFromAxisAngle(AXIS_A, p.drawnHinge - p.drawnLink)).multiply(tmpOffQ.setFromAxisAngle(AXIS_B, p.drawnPlane))
    return
  }
  turnOf(p.drawnLink, p.drawnHinge, p.drawnPlane, tmpTurn, tmpOff)
  copy.quaternion.copy(s.rest).multiply(tmpTurn)
  copy.position.copy(s.restPos).add(tmpOff.applyQuaternion(s.rest).multiplyScalar(copy.scale.x))
}
