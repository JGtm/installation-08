// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * grapple3d_logic.ts — THE GRAPPLESHOT AT A FRAME: how far the hook has flown toward its anchor,
 * and whether it holds.
 *
 * THE SOURCE is the document: `grappleLines[]`, one pull per entry, the window [t0, t1] from the
 * FIRE (or the attach when the fire was not read) to the ARRIVAL measured on the carrier's
 * trajectory, and the anchor point. Between the two the hook travels and the cable pulls; the
 * carrier's own movement toward the anchor is his track, nothing is added to it.
 *
 * THE FLIGHT OF THE HOOK is the measured gap between the fire and the attach: the decoder reads
 * the pair 0.150 s apart, constant over its three witness films (p10 = p50,
 * `third_party/film-decoder/replay/grapple_lines.go`). The document does not say per line whether
 * its `t0` is a fire or an attach; on the local corpus every published pull has its fire read
 * (coverage `lightReads - unpairedFires == pulls`), so the window opens at the fire. A pull whose
 * fire was not read starts at the attach, and its hook would then land one flight late.
 *
 * A function of the frame alone: seeking backwards or forwards gives the same picture.
 *
 * IN FIRST PERSON the cable leaves the viewer's own LEFT hand (the grappleshot is worn on the left
 * forearm): the left hand bone (`b_l_hand`) of the first-person rig as it is drawn at the frame,
 * and, while no rig is drawn (not loaded yet, scope mounted), a fixed point low on the left of the
 * view (`FP_LEFT_HAND_IN_VIEW`). Never the body point, which sits behind the first-person camera.
 */
import * as THREE from 'three'

/**
 * The left hand in the first-person camera frame (three axes: x right, y up, -z forward), in u.
 * ESTIMATE, used only while no rig is drawn: low on the left of the view and just in front of the
 * eye, where the rig's left hand sits at rest (about a forearm, 0.3 u, below and ahead of the eye).
 */
export const FP_LEFT_HAND_IN_VIEW: Readonly<{ x: number; y: number; z: number }> = { x: -0.12, y: -0.12, z: -0.25 }

const view = new THREE.Vector3()

/**
 * fpCableStart — where the cable leaves in first person, written in `out` (world, three axes): the
 * rig's left hand when one is drawn (`rigHand`), otherwise `FP_LEFT_HAND_IN_VIEW` carried by the
 * camera (`eye`, `look`: its world position and orientation).
 */
export function fpCableStart(eye: THREE.Vector3, look: THREE.Quaternion, rigHand: THREE.Vector3 | null, out: THREE.Vector3): THREE.Vector3 {
  if (rigHand) return out.copy(rigHand)
  view.set(FP_LEFT_HAND_IN_VIEW.x, FP_LEFT_HAND_IN_VIEW.y, FP_LEFT_HAND_IN_VIEW.z).applyQuaternion(look)
  return out.copy(eye).add(view)
}

/** The hook's flight from the hand to the anchor (ms): the fire-to-attach gap the decoder measures. */
export const GRAPPLE_HOOK_FLIGHT_MS = 150

/**
 * A pull as the document publishes it (the fields this module reads). `item` (schema 136): the hook
 * held an OBJECT and brought it to the hand; `ta` is the attach frame, when the object leaves its
 * place, and `t1` the carrier's pickup of it (`third_party/film-decoder/replay/grapple_items.go`).
 */
export interface GrapplePull {
  t0: number
  t1: number
  item?: { ta: number; w?: string } | null
}

/** The frame the hook lands: the published attach of an item pull, else the measured flight after the fire. */
function landedAt(pull: GrapplePull, frameMs: number): number {
  if (pull.item && pull.item.ta >= pull.t0) return Math.min(pull.item.ta, pull.t1)
  return pull.t0 + (frameMs > 0 ? Math.min(GRAPPLE_HOOK_FLIGHT_MS / frameMs, pull.t1 - pull.t0) : 0)
}

/**
 * grappleReleased — the pull as the carrier holds it: cut at his first weapon draw after the hook
 * has landed. Drawing a weapon puts the grappleshot away and drops the cable (Jordan, 2026-11-25,
 * on Recharge 1ed01f55: he switches weapons to let go, and the film's draw at frame 1613 falls
 * 0.7 s into a pull the decoder closes at 1672). The document's `t1` is the carrier's closest pass
 * to the anchor within 2.5 s of the attach: no let-go is in the film, so without a draw the pull
 * keeps that end. `draws` are the carrier's own `drawnWeapons` frames. An item pull ends at the
 * pickup, the frame of the draw that equips the item (strictly before `t1` only cuts it).
 */
export function grappleReleased<P extends GrapplePull>(pull: P, draws: readonly number[], frameMs: number): P {
  const landed = landedAt(pull, frameMs)
  let end = pull.t1
  for (const t of draws) if (t > landed && t < end) end = t
  return end === pull.t1 ? pull : { ...pull, t1: end }
}

/** The grapple at one frame. */
export interface GrapplePhase {
  /** Part of the way from the hand to the anchor the hook has flown, in [0, 1]. */
  reach: number
  /** The hook holds the anchor: the cable is taut and pulls. */
  attached: boolean
  /**
   * An item pull only: part of the way from its place back to the hand the held object has come,
   * in [0, 1] (0 until the attach). The hook rides the object.
   */
  carry: number
}

/**
 * grapplePhaseAt — the hook's progress at `frame`, or null outside the pull (before the fire,
 * after the arrival, or an empty window). The flight never outlasts the pull: a pull shorter than
 * the measured flight lands its hook at the arrival. An item pull's hook lands at its attach and
 * the object then comes to the hand at a constant pace, reaching it at the pickup.
 */
export function grapplePhaseAt(pull: GrapplePull, frame: number, frameMs: number): GrapplePhase | null {
  if (!(pull.t1 > pull.t0) || frame < pull.t0 || frame > pull.t1) return null
  const flight = landedAt(pull, frameMs) - pull.t0
  const reach = flight > 0 ? Math.min(1, (frame - pull.t0) / flight) : 1
  return { reach, attached: reach >= 1, carry: pull.item ? grappleCarryAt(pull, frame) ?? 0 : 0 }
}

/**
 * grappleCarryAt — an item pull's object in flight at `frame`: the part of the way from its place to
 * the hand, in [0, 1), from the attach (`item.ta`) to the pickup (`t1`, excluded: the hand holds it
 * then); null outside, or for a pull toward a point. The pace is constant: the film carries the
 * object's departure and its arrival, not its speed in between.
 */
export function grappleCarryAt(pull: GrapplePull, frame: number): number | null {
  const ta = pull.item?.ta
  if (ta === undefined || !(pull.t1 > ta) || frame < ta || frame >= pull.t1) return null
  return (frame - ta) / (pull.t1 - ta)
}

/**
 * ITEM_PAD_RADIUS_U — an item pull's anchor and the pad that held the object (u). The anchor is the
 * object's creation position, the pad its spawner: one and the same point (0.003 u apart on the
 * Shock Rifle of 2b58d3c0); the margin is the server's own crossing tolerance, a meter.
 */
export const ITEM_PAD_RADIUS_U = 1

/**
 * itemPadOf — the index of the pad an item pull takes its object from: the pad of the same weapon
 * (`sameWeapon`, the document's two spellings of an id) within ITEM_PAD_RADIUS_U of the anchor, the
 * nearest; -1 when none (a weapon lying on the ground).
 */
export function itemPadOf(
  pull: { ax: number; ay: number; az?: number; item?: { w: string } | null },
  pads: readonly { x: number; y: number; z?: number; weapon: string }[],
  sameWeapon: (a: string, b: string) => boolean,
): number {
  if (!pull.item) return -1
  let best = -1
  let bestD = ITEM_PAD_RADIUS_U * ITEM_PAD_RADIUS_U
  pads.forEach((pad, i) => {
    if (!sameWeapon(pad.weapon, pull.item!.w)) return
    const dz = pad.z !== undefined && pull.az !== undefined ? pad.z - pull.az : 0
    const d = (pad.x - pull.ax) ** 2 + (pad.y - pull.ay) ** 2 + dz * dz
    if (d <= bestD) {
      best = i
      bestD = d
    }
  })
  return best
}

/** What `grappleHandAt` reads of the scene: the first-person slot and hand, and a player's feet. */
export interface GrappleHandSource {
  firstPersonSlot(frame: number): number | null
  firstPersonLeftHand?: (out: THREE.Vector3) => THREE.Vector3 | null
  slotState(slot: number, frame: number): { x: number; y: number; z: number } | null
  readonly originAboveFloor: number
}

/** Hand height above the feet (u): the cable starts there in third person. */
export const GRAPPLE_HAND_ABOVE_FEET_U = 0.45

/**
 * grappleHandAt — where the cable leaves, and where a pulled object ends, written in `out`: the
 * viewer's own left hand in first person (`firstPersonLeftHand`), otherwise the carrier's hand
 * height over his feet; null when the carrier is not alive at `frame`. `toThree` maps Halo axes.
 */
export function grappleHandAt(
  src: GrappleHandSource,
  slot: number,
  frame: number,
  toThree: (x: number, y: number, z: number) => [number, number, number],
  out: THREE.Vector3,
): THREE.Vector3 | null {
  if (slot === src.firstPersonSlot(frame)) {
    const fp = src.firstPersonLeftHand?.(out) ?? null
    if (fp) return fp
  }
  const s = src.slotState(slot, frame)
  if (!s) return null
  const [x, y, z] = toThree(s.x, s.y, s.z)
  return out.set(x, y - src.originAboveFloor + GRAPPLE_HAND_ABOVE_FEET_U, z)
}
