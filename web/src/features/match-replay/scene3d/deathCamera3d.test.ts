// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { Corpse } from './corpses3d'
import {
  DEATH_CAM, anglesOf, bodyPosition, closeUpView, deathAim, easeInOutQuad, easeOutQuad, mixViews, restingView, startingView, turnedView,
  viewPosition, type DeathCause, type DeathView,
} from './deathCamera3d'
import { deathCauseOf } from './deaths3d'
import { fallSeconds } from './fall3d'
import type { RagdollBake } from './ragdollBake3d'
import { aimDirThree } from './tracks3d'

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

const flat = (v: THREE.Vector3) => v.toArray().map((n) => +n.toFixed(4))
const at = (view: DeathView) => viewPosition(view, new THREE.Vector3())
const center = new THREE.Vector3(0, 0.4, 0)
const head = new THREE.Vector3(0.1, 0.6, 0)
const killed = (x: number, y: number, z: number): DeathCause => ({ toKiller: new THREE.Vector3(x, y, z), splattered: false, own: false })

describe('deathAim (the script\'s GetOutofHelmetRotation)', () => {
  it('faces from the victim to the killer, up or down to them', () => {
    // Three axes: the game's y is -z, so a killer at -z is at heading 90.
    const level = deathAim(killed(0, 0, -5), { h: 10, p: -20 })
    expect(level.h).toBeCloseTo(90)
    expect(level.p).toBeCloseTo(0)
    expect(deathAim(killed(3, 3, 0), { h: 10, p: -20 })).toEqual({ h: expect.closeTo(0), p: expect.closeTo(45) })
  })

  it('keeps the victim\'s own aim with no killer, or one standing on them', () => {
    expect(deathAim(null, { h: 10, p: -20 })).toEqual({ h: 10, p: -20 })
    expect(deathAim({ toKiller: null, splattered: false, own: true }, { h: 10, p: -20 })).toEqual({ h: 10, p: -20 })
    expect(deathAim(killed(0.01, 0, 0), { h: 10, p: -20 })).toEqual({ h: 10, p: -20 })
  })

  it('run over: the victim\'s own aim, level, whoever drove', () => {
    expect(deathAim({ ...killed(0, 0, -5), splattered: true }, { h: 10, p: -20 })).toEqual({ h: 10, p: 0 })
  })

  it('anglesOf undoes aimDirThree', () => {
    const a = anglesOf(new THREE.Vector3(...aimDirThree(-130, 33)))
    expect(a.h).toBeCloseTo(-130)
    expect(a.p).toBeCloseTo(33)
  })
})

describe('the script\'s camera points', () => {
  it('rests 1.3 u from the center, 0.096 rad down, looking at it; 2 u from third person', () => {
    const rest = restingView(center, { h: 0, p: 0 }, false)
    expect(at(rest).x).toBeCloseTo(-1.3 * Math.cos(0.096))
    expect(at(rest).y).toBeCloseTo(0.4 + 1.3 * Math.sin(0.096))
    expect(at(rest).z).toBeCloseTo(0)
    expect(at(restingView(center, { h: 0, p: 0 }, true)).distanceTo(center)).toBeCloseTo(2)
  })

  it('starts 0.125 u behind the head, facing the killer', () => {
    const start = startingView(killed(5, 0, 0), { h: 0, p: 0 }, center, head)
    expect(flat(at(start))).toEqual([-0.025, 0.6, 0])
    expect(start.p).toBe(0)
  })

  it('run over: starts behind the body, 0.2 u up, 10 degrees down', () => {
    const start = startingView({ toKiller: null, splattered: true, own: false }, { h: 0, p: 0 }, center, head)
    const rad = Math.PI / 18
    expect(start.p).toBe(-10)
    expect(at(start).x).toBeCloseTo(-1.3 * Math.cos(rad) + 0.2 * Math.sin(rad))
    expect(at(start).y).toBeCloseTo(0.4 + 1.3 * Math.sin(rad) + 0.2 * Math.cos(rad))
  })

  it('holds each view to its tilt limits', () => {
    const up = { h: 0, p: 80 }
    const drop = DEATH_CAM.pitchRad * (180 / Math.PI)
    expect(startingView(killed(1, 5, 0), up, center, head).p).toBe(10)
    expect(startingView(killed(1, -5, 0), { h: 0, p: -80 }, center, head).p).toBe(-45)
    expect(restingView(center, up, false).p).toBeCloseTo(45 + drop)
    expect(restingView(center, { h: 0, p: -80 }, false).p).toBeCloseTo(-75 + drop)
    expect(closeUpView(restingView(center, up, false), head)).toMatchObject({ p: -20, dist: 0.6, center: head })
  })
})

describe('the script\'s blends', () => {
  it('easeInOutQuad and easeOutQuad run 0 to 1 and hold', () => {
    expect([-1, 0, 0.25, 0.5, 0.75, 1, 2].map(easeInOutQuad)).toEqual([0, 0, 0.125, 0.5, 0.875, 1, 1])
    expect([-1, 0, 0.5, 1, 2].map(easeOutQuad)).toEqual([0, 0, 0.75, 1, 1])
  })

  it('mixViews turns the short way round', () => {
    const a: DeathView = { center, h: 170, p: 0, dist: 1 }
    const mid = mixViews(a, { center: head, h: -170, p: -10, dist: 2 }, 0.5)
    expect(mid.h).toBeCloseTo(180)
    expect(mid.p).toBeCloseTo(-5)
    expect(mid.dist).toBeCloseTo(1.5)
    expect(flat(mid.center)).toEqual([0.05, 0.5, 0])
    expect(flat(a.center)).toEqual([0, 0.4, 0]) // the views it mixes are left alone
  })

  it('a turned view goes to the 1.75 u orbit about the body in 1 s, within the tilt limits', () => {
    const from: DeathView = { center: head, h: 0, p: -20, dist: 0.6 }
    expect(turnedView(from, center, { h: 30, p: -20 }, 0)).toEqual({ center: head, h: 30, p: -20, dist: 0.6 })
    const there = turnedView(from, center, { h: 30, p: 60 }, 1)
    expect(there).toMatchObject({ h: 30, p: 45 })
    expect(there.dist).toBeCloseTo(1.75)
    expect(flat(there.center)).toEqual([0, 0.4, 0])
  })
})

describe('deathCauseOf', () => {
  const death = (killer: string, kind: Corpse['kind'] = 'shot') => ({
    killer, victim: 'A', at: new THREE.Vector3(1, 0, 0), from: new THREE.Vector3(1, 0, -4),
    body: { start: 0, respawn: null, fall: { at: new THREE.Vector3(), dir: new THREE.Vector3(1, 0, 0), h: 0, kind } },
  })
  const teams = (xuid: string) => ({ A: 0, B: 0, C: 1 })[xuid] ?? -1

  it('an enemy: the way to them', () => {
    expect(deathCauseOf(death('C'), teams)).toEqual({ toKiller: new THREE.Vector3(0, 0, -4), splattered: false, own: false })
    expect(deathCauseOf({ ...death('C'), from: null }, teams).toKiller).toBeNull()
    expect(deathCauseOf(death('C', 'splatter'), teams).splattered).toBe(true)
  })

  it('a suicide has no way to go; a teammate is a betrayal; no teams, never one', () => {
    expect(deathCauseOf(death('A'), teams)).toEqual({ toKiller: null, splattered: false, own: true })
    expect(deathCauseOf(death('B'), teams)).toMatchObject({ toKiller: new THREE.Vector3(0, 0, -4), own: true })
    expect(deathCauseOf(death('B'), () => -1).own).toBe(false)
  })
})
