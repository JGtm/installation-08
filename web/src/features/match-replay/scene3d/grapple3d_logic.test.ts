// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import {
  FP_LEFT_HAND_IN_VIEW,
  fpCableStart,
  GRAPPLE_HAND_ABOVE_FEET_U,
  GRAPPLE_HOOK_FLIGHT_MS,
  grappleCarryAt,
  grappleHandAt,
  grapplePhaseAt,
  grappleReleased,
  itemPadOf,
} from './grapple3d_logic'
import { sameWeapon } from '../model/padGrappleTake'

/** 30 ms per frame: the 150 ms flight is five frames. */
const FRAME_MS = 30

describe('grappleReleased — a weapon draw lets go of the cable', () => {
  const pull = { slot: 512, t0: 100, t1: 140 }

  it('ends the pull at the first draw after the hook lands', () => {
    expect(grappleReleased(pull, [90, 120, 130], FRAME_MS)).toEqual({ slot: 512, t0: 100, t1: 120 })
  })

  it('ignores draws during the flight and after the measured end', () => {
    expect(grappleReleased(pull, [103, 150], FRAME_MS)).toBe(pull)
    expect(grappleReleased(pull, [], FRAME_MS)).toBe(pull)
  })
})

describe('grapplePhaseAt — the hook flies, then holds, inside the measured pull', () => {
  const pull = { t0: 100, t1: 140 }

  it('shows nothing before the fire, after the arrival, or on an empty pull', () => {
    expect(grapplePhaseAt(pull, 99, FRAME_MS)).toBeNull()
    expect(grapplePhaseAt(pull, 140.01, FRAME_MS)).toBeNull()
    expect(grapplePhaseAt({ t0: 50, t1: 50 }, 50, FRAME_MS)).toBeNull()
  })

  it('the hook leaves the hand at the fire and reaches the anchor one measured flight later', () => {
    const flightFrames = GRAPPLE_HOOK_FLIGHT_MS / FRAME_MS
    expect(grapplePhaseAt(pull, 100, FRAME_MS)).toEqual({ reach: 0, attached: false, carry: 0 })
    expect(grapplePhaseAt(pull, 100 + flightFrames / 2, FRAME_MS)?.reach).toBeCloseTo(0.5)
    expect(grapplePhaseAt(pull, 100 + flightFrames, FRAME_MS)).toEqual({ reach: 1, attached: true, carry: 0 })
    expect(grapplePhaseAt(pull, 140, FRAME_MS)).toEqual({ reach: 1, attached: true, carry: 0 })
  })

  it('a pull shorter than the flight lands its hook at the arrival', () => {
    const short = { t0: 10, t1: 12 }
    expect(grapplePhaseAt(short, 11, FRAME_MS)?.reach).toBeCloseTo(0.5)
    expect(grapplePhaseAt(short, 12, FRAME_MS)?.attached).toBe(true)
  })

  it('is a function of the frame alone (seeking back gives the same phase)', () => {
    const a = grapplePhaseAt(pull, 102, FRAME_MS)
    grapplePhaseAt(pull, 130, FRAME_MS)
    expect(grapplePhaseAt(pull, 102, FRAME_MS)).toEqual(a)
  })
})

describe('fpCableStart — the first-person cable leaves the viewer\'s left hand', () => {
  const eye = new THREE.Vector3(10, 2, -5)

  it('takes the rig\'s left hand when one is drawn', () => {
    const hand = new THREE.Vector3(9.8, 1.8, -5.3)
    expect(fpCableStart(eye, new THREE.Quaternion(), hand, new THREE.Vector3()).toArray()).toEqual(hand.toArray())
  })

  it('without a rig: low on the left of the view and in front of the eye, carried by the camera', () => {
    // A camera at rest looks along -Z with +X to its right.
    const rest = fpCableStart(eye, new THREE.Quaternion(), null, new THREE.Vector3())
    expect(rest.x).toBeLessThan(eye.x)
    expect(rest.y).toBeLessThan(eye.y)
    expect(rest.z).toBeLessThan(eye.z)
    expect(rest.distanceTo(eye)).toBeCloseTo(Math.hypot(FP_LEFT_HAND_IN_VIEW.x, FP_LEFT_HAND_IN_VIEW.y, FP_LEFT_HAND_IN_VIEW.z))
    // Turned 90 degrees to its left (now looking along -X, its right is -Z): the hand follows.
    const left = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
    const turned = fpCableStart(eye, left, null, new THREE.Vector3())
    expect(turned.x).toBeCloseTo(eye.x + FP_LEFT_HAND_IN_VIEW.z)
    expect(turned.z).toBeCloseTo(eye.z - FP_LEFT_HAND_IN_VIEW.x)
    expect(turned.y).toBeCloseTo(eye.y + FP_LEFT_HAND_IN_VIEW.y)
  })

  it('never starts from the body point behind the camera: the start is in front of the eye', () => {
    const look = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.1)
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(look)
    const start = fpCableStart(eye, look, null, new THREE.Vector3())
    expect(start.clone().sub(eye).dot(forward)).toBeGreaterThan(0)
  })
})
/**
 * 2b58d3c0 (Recharge): TasteThePainbow grapples the Shock Rifle off its pad. The document's pull:
 * the fire at frame 1511, the attach at 1515, the pickup at 1535, anchored on the rifle's pad.
 */
const RIFLE_PULL = { slot: 512, t0: 1511, t1: 1535, ax: 16.13, ay: -13.7, az: 4.49, item: { obj: 1405, w: '1a22fee6', ta: 1515 } }
const FILM_FRAME_MS = 33

describe('an item pull — the hook takes the Shock Rifle and brings it to the hand', () => {
  it('the hook lands at the published attach, then rides the rifle back at a constant pace', () => {
    expect(grapplePhaseAt(RIFLE_PULL, 1511, FILM_FRAME_MS)).toEqual({ reach: 0, attached: false, carry: 0 })
    expect(grapplePhaseAt(RIFLE_PULL, 1513, FILM_FRAME_MS)?.reach).toBeCloseTo(0.5)
    expect(grapplePhaseAt(RIFLE_PULL, 1515, FILM_FRAME_MS)).toEqual({ reach: 1, attached: true, carry: 0 })
    expect(grapplePhaseAt(RIFLE_PULL, 1525, FILM_FRAME_MS)?.carry).toBeCloseTo(0.5)
    expect(grapplePhaseAt(RIFLE_PULL, 1536, FILM_FRAME_MS)).toBeNull()
  })

  it('the rifle is in flight from the attach to the pickup, the hand holding it then', () => {
    expect(grappleCarryAt(RIFLE_PULL, 1514)).toBeNull()
    expect(grappleCarryAt(RIFLE_PULL, 1515)).toBe(0)
    expect(grappleCarryAt(RIFLE_PULL, 1530)).toBeCloseTo(0.75)
    expect(grappleCarryAt(RIFLE_PULL, 1535)).toBeNull()
    expect(grappleCarryAt({ t0: 100, t1: 140 }, 120)).toBeNull()
  })

  it('the draw that equips the rifle at the pickup does not cut the pull; an earlier one does', () => {
    expect(grappleReleased(RIFLE_PULL, [1535], FILM_FRAME_MS)).toBe(RIFLE_PULL)
    expect(grappleReleased(RIFLE_PULL, [1514], FILM_FRAME_MS)).toBe(RIFLE_PULL)
    expect(grappleReleased(RIFLE_PULL, [1520], FILM_FRAME_MS).t1).toBe(1520)
  })

  it('finds the pad that held the rifle: same weapon, within a meter of the anchor', () => {
    // The document's pads of that film, in order: the Shock Rifle's is index 3.
    const pads = [
      { x: -240.34, y: 381.78, z: 39.27, weapon: '0x2B1824D5' },
      { x: 6.02, y: -14.85, z: 2.77, weapon: '0xC3542946' },
      { x: 13.54, y: 1.53, z: 4.94, weapon: '0x3E070217' },
      { x: 16.129517, y: -13.704956, z: 4.4937134, weapon: '0x1A22FEE6' },
      { x: 20.0, y: -12.03, z: 4.92, weapon: '0xFD98554C' },
    ]
    expect(itemPadOf(RIFLE_PULL, pads, sameWeapon)).toBe(3)
    expect(itemPadOf({ ...RIFLE_PULL, ax: 18 }, pads, sameWeapon)).toBe(-1)
    expect(itemPadOf({ ...RIFLE_PULL, item: { ...RIFLE_PULL.item, w: '3e070217' } }, pads, sameWeapon)).toBe(-1)
    expect(itemPadOf({ ...RIFLE_PULL, item: null }, pads, sameWeapon)).toBe(-1)
  })
})

describe('grappleHandAt — where the cable leaves and the pulled object ends', () => {
  const toThree = (x: number, y: number, z: number): [number, number, number] => [x, z, -y]
  const src = (fp: number | null, rigHand: THREE.Vector3 | null) => ({
    firstPersonSlot: () => fp,
    firstPersonLeftHand: (out: THREE.Vector3) => (rigHand ? out.copy(rigHand) : null),
    slotState: (slot: number) => (slot === 512 ? { x: 10.55, y: -10.8, z: 3.5 } : null),
    originAboveFloor: 0.2,
  })

  it('in third person, the carrier\'s hand height over his feet', () => {
    const hand = grappleHandAt(src(null, null), 512, 1525, toThree, new THREE.Vector3())
    expect(hand?.toArray()).toEqual([10.55, 3.5 - 0.2 + GRAPPLE_HAND_ABOVE_FEET_U, 10.8])
    expect(grappleHandAt(src(null, null), 513, 1525, toThree, new THREE.Vector3())).toBeNull()
  })

  it('in first person, the viewer\'s own left hand', () => {
    const rig = new THREE.Vector3(1, 2, 3)
    expect(grappleHandAt(src(512, rig), 512, 1525, toThree, new THREE.Vector3())?.toArray()).toEqual([1, 2, 3])
  })
})
