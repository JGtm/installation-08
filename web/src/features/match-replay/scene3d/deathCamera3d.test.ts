// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { Corpse } from './corpses3d'
import { bodyPosition, deathCameraBlend, deathCameraPose, povSubject } from './deathCamera3d'
import { fallSeconds } from './fall3d'
import type { RagdollBake } from './ragdollBake3d'

describe('bodyPosition', () => {
  const corpse: Corpse = {
    at: new THREE.Vector3(2, 0, 3),
    dir: new THREE.Vector3(1, 0, 0),
    h: 0,
    kind: 'shot',
  }
  const out = () => new THREE.Vector3()

  it('baked: the body is at rest, at the bake\'s spot', () => {
    const bake = { feet: new THREE.Vector3(5, 0, 7) } as unknown as RagdollBake
    expect(bodyPosition(corpse, 1, bake, out())).toEqual(new THREE.Vector3(5, 0, 7))
  })

  it('falling: at death the body is at the victim\'s feet', () => {
    expect(bodyPosition(corpse, 0, null, out())).toEqual(new THREE.Vector3(2, 0, 3))
  })

  it('falling: once the fall ends the body has slid along the impulse', () => {
    const slide = 0.08 // `shot`: STYLES.shot.slide
    const p = bodyPosition(corpse, fallSeconds('shot'), null, out())
    expect(p).toEqual(new THREE.Vector3(2 + slide, 0, 3))
  })
})

describe('povSubject', () => {
  it('alive: the player, in first person', () => {
    expect(povSubject(true, null, 0)).toEqual({ kind: 'fp' })
  })

  it('dead with a body: the body, in third person', () => {
    const body = new THREE.Vector3(1, 0, 2)
    expect(povSubject(false, body, 45)).toEqual({ kind: 'corpse', feet: body, heading: 45 })
  })

  it('dead with no body: nothing, the eye stays where it was', () => {
    expect(povSubject(false, null, 0)).toEqual({ kind: 'hold' })
  })

  it('the respawn frame (reloaded sample) returns to first person', () => {
    expect(povSubject(true, new THREE.Vector3(1, 0, 2), 0)).toEqual({ kind: 'fp' })
  })
})

describe('deathCameraPose (the game GlobalDeathCam)', () => {
  const fresh = () => ({ position: new THREE.Vector3(), look: new THREE.Vector3() })

  it('a body at the origin, heading 0: looks at 0.4 u above the floor from 1.3 u back, pitched down 0.096 rad', () => {
    const pose = deathCameraPose(new THREE.Vector3(0, 0, 0), 0, fresh())
    expect(pose.look.toArray()).toEqual([0, 0.4, 0])
    expect(pose.position.x).toBeCloseTo(-1.3 * Math.cos(0.096))
    expect(pose.position.y).toBeCloseTo(0.4 + 1.3 * Math.sin(0.096))
    expect(pose.position.z).toBeCloseTo(0)
    expect(pose.position.distanceTo(pose.look)).toBeCloseTo(1.3)
  })

  it('moving the body moves the eye and the look-at point by the same amount', () => {
    const a = deathCameraPose(new THREE.Vector3(0, 0, 0), 30, fresh())
    const b = deathCameraPose(new THREE.Vector3(4, 1, -3), 30, fresh())
    expect(b.position.clone().sub(a.position).toArray().map((v) => +v.toFixed(6))).toEqual([4, 1, -3])
    expect(b.look.clone().sub(a.look).toArray().map((v) => +v.toFixed(6))).toEqual([4, 1, -3])
  })
})

describe('deathCameraBlend', () => {
  it('runs 0 -> 1 over the 2 s transition, eased at both ends', () => {
    expect(deathCameraBlend(0)).toBe(0)
    expect(deathCameraBlend(1)).toBeCloseTo(0.5)
    expect(deathCameraBlend(0.2)).toBeLessThan(0.1)
    expect(deathCameraBlend(2)).toBe(1)
    expect(deathCameraBlend(5)).toBe(1)
  })
})