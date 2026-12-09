// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * mapMotion3d.ts — THE MAP'S MOVING NODES, posed on their footage loop each frame.
 *
 * The map build can publish nodes that move on a game loop (Recharge's four pillars,
 * `mobile:<tag>@<i>`): the GLB carries no animation for them, only an extras record
 * (`userData.levelupMotion`, glTF extras loaded by the GLTFLoader into userData) with the
 * loop's times and offsets. This module collects those nodes from the map root, stores
 * their loaded translations (the pack's own, kept: the motion is ADDITIVE over them), and
 * `apply` poses them for the film's time.
 *
 * A node can also TURN (`RotationInfo`, path "rotation", himap tournants.go): a machine part its
 * own game clip spins, the keys the clip's frames (Recharge's Whirlpool Dam turbine fans).
 *
 * The extras' `offsets` are world units (the pack's nodes sit at the world origin under a
 * ~0.73 uniform scale): a node under a scaled parent takes them divided by the parent's
 * scale, so the world displacement is transformed into the parent's local space.
 */
import * as THREE from 'three'

/** A motion node's extras, as the map build publishes them (`levelupMotion`). */
export interface MotionInfo {
  source: string
  period: number
  group: string
  tag: string
  position: [number, number, number]
  path: string
  additive: boolean
  times: number[]
  offsets: number[]
  /** The clip time (s) at the match start (its clock at 12:00), with `phaseAt` "matchStart". */
  phase?: number
  phaseAt?: string
}

/**
 * clipTime: the loop's time at film time `filmSeconds`. With a phase against the match start and
 * the film time of that start (`matchStartSeconds`, the HUD clock's 12:00), the loop is at
 * (filmSeconds - matchStartSeconds + phase) mod period (Recharge: fitted to one film, infinite-library
 * 4bbe8f2). Without either, the film time mod the period (the phase is then unknown).
 */
export function clipTime(info: Pick<MotionInfo, 'period' | 'phase' | 'phaseAt'>, filmSeconds: number, matchStartSeconds: number | null): number {
  const phased = typeof info.phase === 'number' && info.phaseAt === 'matchStart' && matchStartSeconds !== null
  const t = phased ? filmSeconds - matchStartSeconds + info.phase! : filmSeconds
  return ((t % info.period) + info.period) % info.period
}

/**
 * moveStarts: the clip times (s) at which node `info` starts a move, a key whose segment moves after
 * a held one (the loop wraps: the first key follows the last segment). Recharge's battery pistons
 * move twice a loop (down and back up, 5 s each).
 */
export function moveStarts(info: Pick<MotionInfo, 'times' | 'offsets'>): number[] {
  const { times, offsets } = info
  const n = times.length - 1
  const moving = (i: number) => offsets[i + 1] !== offsets[i]
  const out: number[] = []
  for (let i = 0; i < n; i++) if (moving(i) && !moving((i - 1 + n) % n)) out.push(times[i])
  return out
}

/** A moving node as a trigger: its world box at the loaded pose, its loop, its move starts (`moveStarts`). */
export interface MotionTrigger {
  box: THREE.Box3
  info: MotionInfo
  starts: number[]
}

/**
 * A turning node's extras (`levelupMotion` with path "rotation", himap tournants.go): the node
 * turns by `angles[i]` (radians, unwrapped, right hand) about the line through `pivot` along
 * `axis`, both in the GLB's own frame, on top of its loaded pose. The keys are the game clip's own
 * frames (Recharge's Whirlpool Dam turbine: two fans at 720 and 360 deg/s, infinite-library
 * recharge-turbine.md); the loop starts with the machine, its phase against the match unknown.
 */
export interface RotationInfo {
  source: string
  period: number
  group: string
  tag: string
  position: [number, number, number]
  path: 'rotation'
  pivot: [number, number, number]
  axis: [number, number, number]
  times: number[]
  angles: number[]
  graph?: string
  clip?: string
}

/**
 * EXCEPTION (docs/EXCEPTIONS.md, Jordan 2026-11-30): playback rates set by eye, not from game data,
 * by turning clip's graph. Recharge's turbine (jmad 445e6e32) plays at 1/20 so its faster fan turns
 * once in 10 s (6 rpm, as Jordan sees it in game); the rate the game applies is not decoded.
 */
const ROTATION_PLAYBACK_EXCEPTIONS: Readonly<Record<string, number>> = { '445e6e32': 1 / 20 }

interface MotionNode {
  object: THREE.Object3D
  /** The translation as loaded: `apply` writes `base + offset`, never replaces it. */
  base: THREE.Vector3
  info: MotionInfo
  /** The parent's world matrix the node's subtree was last brought up to date under (`Kept`). */
  kept: Kept
}

interface RotationNode {
  object: THREE.Object3D
  /** The pose as loaded: `apply` turns it about the pivot, never replaces it. */
  base: THREE.Vector3
  baseQuaternion: THREE.Quaternion
  info: RotationInfo
  pivot: THREE.Vector3
  axis: THREE.Vector3
  kept: Kept
}

/**
 * Kept: what a motion node's subtree world matrices were last computed from (`MapMotion.settle`):
 * its own position and rotation and its parent's world matrix. `apply` skips the subtree's update
 * when all three are unchanged: the update would write the same matrices (the map root is frozen,
 * so nothing else updates them in between).
 */
interface Kept {
  valid: boolean
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: THREE.Vector3
  parentWorld: THREE.Matrix4
}

const newKept = (): Kept => ({ valid: false, position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(), parentWorld: new THREE.Matrix4() })

/** Scratch for `apply`, so a tick allocates nothing. */
const INVERSE = new THREE.Matrix4()
const ORIGIN = new THREE.Vector3()
const DELTA = new THREE.Vector3()

/** A usable motion record: a positive period and same-length, non-empty `times` and `offsets`. */
function isMotionInfo(info: unknown): info is MotionInfo {
  if (!info || typeof info !== 'object') return false
  const { period, times, offsets } = info as Partial<MotionInfo>
  return typeof period === 'number' && period > 0
    && Array.isArray(times) && Array.isArray(offsets)
    && times.length === offsets.length && times.length > 0
}

const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))

/** A usable rotation record: path "rotation", a positive period, a pivot, a nonzero axis, same-length keys. */
export function isRotationInfo(info: unknown): info is RotationInfo {
  if (!info || typeof info !== 'object') return false
  const { path, period, times, angles, pivot, axis } = info as Partial<RotationInfo>
  return path === 'rotation' && typeof period === 'number' && period > 0
    && isVec3(pivot) && isVec3(axis) && Math.hypot(...axis) > 1e-6
    && Array.isArray(times) && Array.isArray(angles)
    && times.length === angles.length && times.length > 0
}

/**
 * rotationAngle: the turning node's angle (radians) at loop time `t` (s), linear between keys. The
 * keys are the clip's frames (one per 1/30 s), the last one closing the loop on the first pose.
 */
export function rotationAngle(info: Pick<RotationInfo, 'times' | 'angles'>, t: number): number {
  const { times, angles } = info
  let lo = 0
  while (lo < times.length - 1 && times[lo + 1] < t) lo++
  if (lo >= times.length - 1) return angles[angles.length - 1]
  const span = times[lo + 1] - times[lo]
  return span > 0 ? angles[lo] + (angles[lo + 1] - angles[lo]) * ((t - times[lo]) / span) : angles[lo]
}

/**
 * motionNodeOf: the motion node an object belongs to (itself or the nearest ancestor carrying a
 * usable `userData.levelupMotion`), null without one.
 */
export function motionNodeOf(object: THREE.Object3D): THREE.Object3D | null {
  let o: THREE.Object3D | null = object
  while (o) {
    const info = o.userData?.levelupMotion
    if (isMotionInfo(info) || isRotationInfo(info)) return o
    o = o.parent
  }
  return null
}

/**
 * collectMotionNodes returns the motion nodes of a loaded map root, every node of a motion
 * subtree in (the whole pillar moves, its meshes included): a node without the extras, or with a
 * malformed one, is absent from the map and so is its subtree. Moving and turning nodes alike.
 */
export function collectMotionNodes(root: THREE.Object3D): Map<THREE.Object3D, MotionInfo | RotationInfo> {
  const found = new Map<THREE.Object3D, MotionInfo | RotationInfo>()
  root.traverse((o) => {
    const node = motionNodeOf(o)
    if (node) found.set(o, node.userData.levelupMotion as MotionInfo | RotationInfo)
  })
  return found
}

/**
 * MapMotion poses a map's motion nodes on their loop: the moving ones (a translation loop) and the
 * turning ones (`RotationInfo`).
 */
export class MapMotion {
  private readonly nodes: MotionNode[] = []
  private readonly turning: RotationNode[] = []
  private readonly turn = new THREE.Quaternion()
  private readonly arm = new THREE.Vector3()

  constructor(root: THREE.Object3D) {
    for (const [object, info] of collectMotionNodes(root)) {
      // The motion node itself (the nearest motion ancestor of its own subtree).
      if (motionNodeOf(object) !== object) continue
      if (isRotationInfo(info)) {
        // The pivot and axis are in the GLB's own frame, the frame of the node's parent: a mobile
        // node is a root node of the GLB, under the loader's scene group (checked live on Recharge,
        // 2026-11-29: both identity).
        this.turning.push({ object, base: object.position.clone(), baseQuaternion: object.quaternion.clone(), info,
          pivot: new THREE.Vector3(...info.pivot), axis: new THREE.Vector3(...info.axis).normalize(), kept: newKept() })
      } else {
        this.nodes.push({ object, base: object.position.clone(), info, kept: newKept() })
      }
    }
  }

  get count(): number {
    return this.nodes.length + this.turning.length
  }

  /** The nodes as triggers (`MotionTrigger`), their boxes measured at the loaded pose. */
  triggers(): MotionTrigger[] {
    return this.nodes.map((n) => {
      const at = n.object.position.clone()
      n.object.position.copy(n.base)
      n.object.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(n.object)
      n.object.position.copy(at)
      n.object.updateMatrixWorld(true)
      n.kept.valid = false // setFromObject updated the parents too: the next apply updates in full
      return { box, info: n.info, starts: moveStarts(n.info) }
    })
  }

  /**
   * Poses every motion node at `filmSeconds`, the match's clock reading 12:00 at
   * `matchStartSeconds` of film (null: unknown, the loop then runs on the film time; `clipTime`).
   * The keys are every 0.5 s during each move, easing already baked, so a plain linear read
   * between keys is right.
   */
  apply(filmSeconds: number, matchStartSeconds: number | null = null): void {
    for (const n of this.nodes) {
      const { times, offsets } = n.info
      // The loop is a full round trip, the first and last keys meeting (`clipTime`).
      const t = clipTime(n.info, filmSeconds, matchStartSeconds)
      let lo = 0
      while (lo < times.length - 1 && times[lo + 1] < t) lo++
      const span = times[lo + 1] - times[lo]
      const offset = span > 0 ? offsets[lo] + (offsets[lo + 1] - offsets[lo]) * ((t - times[lo]) / span) : offsets[lo]
      n.object.position.copy(n.base)
      if (n.object.parent) {
        n.object.parent.updateWorldMatrix(true, false)
        // The same operations as a fresh inverse and vectors, on scratch: the same numbers.
        INVERSE.copy(n.object.parent.matrixWorld).invert()
        ORIGIN.set(0, 0, 0).applyMatrix4(INVERSE)
        DELTA.set(0, offset, 0).applyMatrix4(INVERSE).sub(ORIGIN)
        n.object.position.add(DELTA)
      } else {
        n.object.position.y += offset
      }
      settle(n.object, n.kept)
    }
    for (const n of this.turning) {
      // No phase against the match is known: the loop runs on the film time (`clipTime`).
      const rate = n.info.graph ? (ROTATION_PLAYBACK_EXCEPTIONS[n.info.graph] ?? 1) : 1
      const angle = rotationAngle(n.info, clipTime(n.info, filmSeconds * rate, null))
      // Turned about the line through the pivot: position p + R(base - p), rotation R x base.
      this.turn.setFromAxisAngle(n.axis, angle)
      this.arm.copy(n.base).sub(n.pivot).applyQuaternion(this.turn)
      n.object.position.copy(n.pivot).add(this.arm)
      n.object.quaternion.copy(this.turn).multiply(n.baseQuaternion)
      settle(n.object, n.kept)
    }
  }

  /** Restore loaded transforms before a cached map is reused. */
  restore(): void {
    for (const n of this.nodes) {
      n.object.position.copy(n.base)
      n.object.updateMatrixWorld(true)
      n.kept.valid = false
    }
    for (const n of this.turning) {
      n.object.position.copy(n.base)
      n.object.quaternion.copy(n.baseQuaternion)
      n.object.updateMatrixWorld(true)
      n.kept.valid = false
    }
  }
}

/**
 * settle brings `o`'s subtree world matrices up to date (`updateMatrixWorld(true)`), unless they
 * were last computed from the same position, rotation and parent world matrix (`Kept`): a node
 * holding its pose (paused, before its move, at a hold key) costs no subtree update per tick.
 */
function settle(o: THREE.Object3D, kept: Kept): void {
  const parentWorld = o.parent?.matrixWorld
  if (kept.valid && kept.position.equals(o.position) && kept.quaternion.equals(o.quaternion) && kept.scale.equals(o.scale) && (!parentWorld || kept.parentWorld.equals(parentWorld))) return
  o.updateMatrixWorld(true)
  kept.valid = true
  kept.position.copy(o.position)
  kept.quaternion.copy(o.quaternion)
  kept.scale.copy(o.scale)
  if (parentWorld) kept.parentWorld.copy(parentWorld)
}
