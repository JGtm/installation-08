// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'

import { BODY_CENTER, BODY_LENGTH, BODY_RADIUS, HEAD_TOP } from './body3d'
import { PROBE_RENDER_ORDER } from './highlightMeter3d'
import {
  BOX_HALF_WIDTH, BOX_MARGIN, decideReset, FORWARD_SEEK_MS, FREE_CAMERA_SETTLE_FRAMES, HIDE_AFTER_RESULTS, inflateBox,
  makeQueryMaterial, makeQueryProxy, MOTION_LEAD, PLAYER_QUERY_LAYER, PlayerQueries, playerBox, QUERY_RENDER_ORDER,
  QueryTrack, type ResetFrameState, SHOW_HOLD_FRAMES,
  type OcclusionQueryOps,
} from './playerQuery3d'

describe('QueryTrack', () => {
  it('hides only after HIDE_AFTER_RESULTS consecutive blocked answers', () => {
    const t = new QueryTrack()
    for (let i = 0; i < HIDE_AFTER_RESULTS - 1; i++) {
      t.result(false, t.epoch)
      expect(t.tick()).toBe(false)
    }
    t.result(false, t.epoch)
    expect(t.tick()).toBe(true)
  })

  it('a passing answer breaks the streak', () => {
    const t = new QueryTrack()
    for (let i = 0; i < HIDE_AFTER_RESULTS - 1; i++) t.result(false, t.epoch)
    t.result(true, t.epoch)
    t.result(false, t.epoch)
    expect(t.tick()).toBe(false)
    expect(t.blocked).toBe(1)
  })

  it('shows at once on one passing answer, then holds SHOW_HOLD_FRAMES frames', () => {
    const t = new QueryTrack()
    for (let i = 0; i < HIDE_AFTER_RESULTS; i++) t.result(false, t.epoch)
    expect(t.tick()).toBe(true)
    t.result(true, t.epoch)
    expect(t.hidden).toBe(false)
    // Blocked every frame from here: hidden again only once the hold has run out.
    let frames = 0
    for (; frames < SHOW_HOLD_FRAMES + 5; frames++) {
      t.result(false, t.epoch)
      if (t.tick()) break
    }
    expect(frames).toBe(SHOW_HOLD_FRAMES - 1)
  })

  it('reset makes the player visible and ignores answers asked before it', () => {
    const t = new QueryTrack()
    for (let i = 0; i < HIDE_AFTER_RESULTS; i++) t.result(false, t.epoch)
    expect(t.tick()).toBe(true)
    const old = t.epoch
    t.reset()
    expect(t.hidden).toBe(false)
    for (let i = 0; i < HIDE_AFTER_RESULTS; i++) t.result(false, old)
    expect(t.tick()).toBe(false)
    expect(t.blocked).toBe(0)
  })
})

describe('decideReset', () => {
  const base: ResetFrameState = { mode: 'fp', view: '3d', povXuid: 'a', filmMs: 1000 }

  it('a mode change resets, alone', () => {
    expect(decideReset(base, { ...base, mode: 'tp' }, false, true, Infinity)).toBe('mode')
  })

  it('a view change resets, alone', () => {
    expect(decideReset(base, { ...base, view: 'top' }, false, true, Infinity)).toBe('view')
  })

  it('a pov change resets, alone', () => {
    expect(decideReset(base, { ...base, povXuid: 'b' }, false, true, Infinity)).toBe('pov')
  })

  it('a backward film step resets, any size', () => {
    expect(decideReset(base, { ...base, filmMs: base.filmMs - 1 }, false, true, Infinity)).toBe('seek')
    expect(decideReset(base, { ...base, filmMs: base.filmMs - 10_000 }, false, true, Infinity)).toBe('seek')
  })

  it('a forward step within the playback bound does not reset; beyond it does', () => {
    expect(decideReset(base, { ...base, filmMs: base.filmMs + FORWARD_SEEK_MS }, false, true, Infinity)).toBe(null)
    expect(decideReset(base, { ...base, filmMs: base.filmMs + FORWARD_SEEK_MS + 1 }, false, true, Infinity)).toBe('seek')
  })

  it('a free camera resets every frame while moving, and for FREE_CAMERA_SETTLE_FRAMES after, then stops', () => {
    expect(decideReset(base, base, true, false, 0)).toBe('free-camera')
    expect(decideReset(base, base, false, false, FREE_CAMERA_SETTLE_FRAMES)).toBe('free-camera')
    expect(decideReset(base, base, false, false, FREE_CAMERA_SETTLE_FRAMES + 1)).toBe(null)
  })

  it('an attached camera moving does not reset', () => {
    expect(decideReset(base, base, true, true, 0)).toBe(null)
  })

  it('nothing changing does not reset', () => {
    expect(decideReset(base, base, false, true, Infinity)).toBe(null)
  })
})

describe('playerBox', () => {
  const center = new THREE.Vector3(3, 2, -1)
  const feet = center.y - BODY_CENTER

  it('covers the feet to above the head and the horizontal half width', () => {
    const b = playerBox(center, new THREE.Box3())
    expect(b.min.y).toBeLessThan(feet)
    expect(b.max.y).toBeGreaterThan(feet + HEAD_TOP)
    expect(b.max.x - center.x).toBeCloseTo(BOX_HALF_WIDTH)
    expect(center.z - b.min.z).toBeCloseTo(BOX_HALF_WIDTH)
  })

  it('contains the body capsule and a point 0.4 u out horizontally', () => {
    const b = playerBox(center, new THREE.Box3())
    const bottom = feet + BODY_CENTER - BODY_LENGTH / 2 - BODY_RADIUS
    for (const y of [bottom, feet + BODY_CENTER, feet + HEAD_TOP]) {
      for (const [dx, dz] of [[BODY_RADIUS, 0], [-BODY_RADIUS, 0], [0, BODY_RADIUS], [0, -BODY_RADIUS]]) {
        expect(b.containsPoint(new THREE.Vector3(center.x + dx, y, center.z + dz))).toBe(true)
      }
    }
    expect(b.containsPoint(new THREE.Vector3(center.x + 0.4, center.y, center.z))).toBe(true)
    expect(b.containsPoint(new THREE.Vector3(center.x, center.y, center.z - 0.4))).toBe(true)
  })

  it('inflates by the margin plus the lead times the displacement', () => {
    const still = inflateBox(playerBox(center, new THREE.Box3()), new THREE.Vector3())
    expect(still.max.x - center.x).toBeCloseTo(BOX_HALF_WIDTH + BOX_MARGIN)
    const moving = inflateBox(playerBox(center, new THREE.Box3()), new THREE.Vector3(-0.2, 0, 0.1))
    expect(moving.max.x - center.x).toBeCloseTo(BOX_HALF_WIDTH + BOX_MARGIN + MOTION_LEAD * 0.2)
    expect(center.x - moving.min.x).toBeCloseTo(BOX_HALF_WIDTH + BOX_MARGIN + MOTION_LEAD * 0.2)
    expect(moving.max.z - center.z).toBeCloseTo(BOX_HALF_WIDTH + BOX_MARGIN + MOTION_LEAD * 0.1)
    expect(moving.max.y - still.max.y).toBeCloseTo(0)
  })
})

describe('the proxy', () => {
  it('writes nothing, tests depth, draws after the opaque list in one pass', () => {
    const m = makeQueryMaterial()
    expect(m.colorWrite).toBe(false)
    expect(m.depthWrite).toBe(false)
    expect(m.depthTest).toBe(true)
    expect(m.stencilWrite).toBe(false)
    expect(m.transparent).toBe(true)
    expect(m.side).toBe(THREE.DoubleSide)
    expect(m.forceSinglePass).toBe(true)
    expect(m.fog).toBe(false)
  })

  it('lives on its own layer alone, just after the meter probe, never culled, raycast or outlined', () => {
    const mesh = makeQueryProxy(new THREE.BoxGeometry(1, 1, 1), makeQueryMaterial())
    expect(mesh.layers.mask).toBe(1 << PLAYER_QUERY_LAYER)
    expect(PLAYER_QUERY_LAYER).toBeGreaterThanOrEqual(11)
    expect(mesh.renderOrder).toBe(QUERY_RENDER_ORDER)
    expect(QUERY_RENDER_ORDER).toBeGreaterThan(PROBE_RENDER_ORDER)
    expect(QUERY_RENDER_ORDER).toBeLessThan(-1e6)
    expect(mesh.castShadow).toBe(false)
    expect(mesh.matrixAutoUpdate).toBe(false)
    expect(mesh.userData.noOutline).toBe(true)
    expect(mesh.visible).toBe(false)
    const hits: THREE.Intersection[] = []
    mesh.raycast(new THREE.Raycaster(), hits)
    expect(hits).toHaveLength(0)
  })
})

/** A stand-in for WebGL2's queries: each answer becomes available `delay` frames after it is asked. */
class FakeQueries implements OcclusionQueryOps<number> {
  next = 1
  activeQuery: number | null = null
  asked = new Map<number, { frame: number; passed: boolean }>()
  frame = 0
  delay = 1
  /** What the next ended query answers. */
  answer = false
  isLost = false
  removed: number[] = []
  create(): number { return this.next++ }
  begin(q: number): void {
    if (this.activeQuery !== null) throw new Error('two occlusion queries active')
    this.activeQuery = q
  }
  end(): void {
    if (this.activeQuery === null) throw new Error('no query active')
    this.asked.set(this.activeQuery, { frame: this.frame, passed: this.answer })
    this.activeQuery = null
  }
  available(q: number): boolean {
    const a = this.asked.get(q)
    return !!a && this.frame - a.frame >= this.delay
  }
  passed(q: number): boolean { return this.asked.get(q)?.passed ?? false }
  remove(q: number): void { this.removed.push(q) }
  lost(): boolean { return this.isLost }
}

function camera(): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera()
  c.position.set(0, 1, 10)
  c.updateMatrixWorld()
  return c
}

/** drawArmed stands in for the scene pass: each visible proxy's draw wrapped in its callbacks. */
function drawArmed(q: PlayerQueries<number>, keys: string[]): number {
  let drawn = 0
  for (const k of keys) {
    const m = q.proxyMesh(k)
    if (!m || !m.visible) continue
    const before = m.onBeforeRender as unknown as () => void
    const after = m.onAfterRender as unknown as () => void
    before()
    after()
    drawn++
  }
  return drawn
}

/** One frame: answers read, player `key` at `center` tested, its box drawn; returns whether it is hidden. */
function frame(q: PlayerQueries<number>, ops: FakeQueries, cam: THREE.Camera, center: THREE.Vector3, filmMs: number, key = 'a'): boolean {
  ops.frame++
  q.beginFrame(cam, filmMs)
  const hidden = q.player(key, center, null, null)
  q.endFrame()
  drawArmed(q, [key])
  return hidden
}

describe('PlayerQueries', () => {
  const far = new THREE.Vector3(0, 1, -20)

  it('never hides on the first frame, and only after HIDE_AFTER_RESULTS blocked answers', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    const hiddenAt: boolean[] = []
    for (let f = 0; f < 12; f++) hiddenAt.push(frame(q, ops, cam, far, f * 16))
    expect(hiddenAt[0]).toBe(false)
    // One answer a frame: asked on a frame's draw, read at the next frame's start.
    const first = hiddenAt.indexOf(true)
    expect(first).toBeGreaterThanOrEqual(HIDE_AFTER_RESULTS)
    expect(hiddenAt.slice(first).every((h) => h)).toBe(true)
  })

  it('draws each box at most once per frame, and keeps asking while hidden', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    for (let f = 0; f < 10; f++) frame(q, ops, cam, far, f * 16)
    expect(q.isHidden('a')).toBe(true)
    ops.frame++
    q.beginFrame(cam, 200)
    q.player('a', far, null, null)
    q.endFrame()
    expect(q.armed).toBe(1)
    expect(drawArmed(q, ['a'])).toBe(1)
    expect(drawArmed(q, ['a'])).toBe(0) // a second render of the scene the same frame draws nothing
  })

  it('shows on the frame a passing answer is read', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    let f = 0
    for (; f < 10; f++) frame(q, ops, cam, far, f * 16)
    expect(q.isHidden('a')).toBe(true)
    // Make sure an answer is in flight, then let it pass.
    ops.answer = true
    let shownAt = -1
    for (let k = 0; k < 4; k++, f++) {
      ops.frame++
      q.beginFrame(cam, f * 16)
      const read = q.read
      const hidden = q.player('a', far, null, null)
      q.endFrame()
      drawArmed(q, ['a'])
      if (!hidden) {
        shownAt = k
        expect(read).toBe(1)
        break
      }
    }
    expect(shownAt).toBeGreaterThanOrEqual(0)
  })

  it('a player leaving the frustum is reset and its pending answer ignored', () => {
    const ops = new FakeQueries()
    ops.delay = 2 // an answer is pending when the player leaves
    const q = new PlayerQueries(ops)
    const cam = camera()
    let f = 0
    for (; f < 10; f++) frame(q, ops, cam, far, f * 16)
    expect(q.isHidden('a')).toBe(true)
    ops.frame++
    q.beginFrame(cam, f++ * 16)
    q.skip('a')
    q.endFrame()
    expect(q.isHidden('a')).toBe(false)
    // Back in view: not hidden before four new blocked answers.
    const back: boolean[] = []
    for (let k = 0; k < 4; k++, f++) back.push(frame(q, ops, cam, far, f * 16))
    expect(back.every((h) => !h)).toBe(true)
  })

  it('a player near the camera, or whose box holds it, is visible without a query', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    for (let f = 0; f < 10; f++) {
      ops.frame++
      q.beginFrame(cam, f * 16)
      expect(q.player('a', new THREE.Vector3(0, 1, 9.5), null, null)).toBe(false)
      q.endFrame()
      expect(q.armed).toBe(0)
      expect(drawArmed(q, ['a'])).toBe(0)
    }
  })

  it('resetAll ignores every answer in flight (a seek, a cut)', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    ops.delay = 3
    let f = 0
    for (; f < 20; f++) frame(q, ops, cam, far, f * 16)
    expect(q.isHidden('a')).toBe(true)
    q.resetAll()
    expect(q.isHidden('a')).toBe(false)
    // The answer asked before the reset arrives within `delay` frames: ignored.
    const after: boolean[] = []
    for (let k = 0; k < 3; k++, f++) after.push(frame(q, ops, cam, far, f * 16))
    expect(after.every((h) => !h)).toBe(true)
  })

  it('a film time jump (seek) and a camera cut reset everyone', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    let f = 0
    for (; f < 10; f++) frame(q, ops, cam, far, f * 16)
    expect(q.isHidden('a')).toBe(true)
    expect(frame(q, ops, cam, far, 60_000)).toBe(false)
    for (let k = 0; k < 10; k++) frame(q, ops, cam, far, 60_000 + k * 16)
    expect(q.isHidden('a')).toBe(true)
    cam.position.set(30, 1, 10)
    cam.updateMatrixWorld()
    expect(frame(q, ops, cam, far, 60_200)).toBe(false)
    for (let k = 0; k < 10; k++) frame(q, ops, cam, far, 60_216 + k * 16)
    expect(q.isHidden('a')).toBe(true)
    cam.rotation.y = Math.PI / 4
    cam.updateMatrixWorld()
    expect(frame(q, ops, cam, far, 60_400)).toBe(false)
  })

  it('a context loss resets everyone and asks nothing until it is back', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    let f = 0
    for (; f < 10; f++) frame(q, ops, cam, far, f * 16)
    expect(q.isHidden('a')).toBe(true)
    ops.isLost = true
    expect(frame(q, ops, cam, far, f++ * 16)).toBe(false)
    expect(q.armed).toBe(0)
    ops.isLost = false
    expect(frame(q, ops, cam, far, f++ * 16)).toBe(false)
    expect(q.armed).toBe(1)
  })

  it('without WebGL2 it asks nothing and hides no one', () => {
    const q = new PlayerQueries<number>(null)
    const cam = camera()
    for (let f = 0; f < 10; f++) {
      q.beginFrame(cam, f * 16)
      expect(q.player('a', far, null, null)).toBe(false)
      q.endFrame()
      expect(q.armed).toBe(0)
    }
  })

  it('dispose deletes every query and leaves the scene', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const scene = new THREE.Scene()
    scene.add(q.root)
    const cam = camera()
    for (let f = 0; f < 3; f++) {
      ops.frame++
      q.beginFrame(cam, f * 16)
      q.player('a', far, null, null)
      q.player('b', new THREE.Vector3(2, 1, -20), null, null)
      q.endFrame()
      drawArmed(q, ['a', 'b'])
    }
    q.dispose()
    expect(ops.removed.sort()).toEqual([1, 2])
    expect(q.root.parent).toBe(null)
  })

  it('a mode change resets, even with no camera motion, and is published as lastReset', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    let f = 0
    const state = { mode: 'fp', view: '3d', povXuid: 'x', attached: true }
    for (; f < 10; f++) {
      ops.frame++
      q.beginFrame(cam, f * 16, state)
      q.player('a', far, null, null)
      q.endFrame()
      drawArmed(q, ['a'])
    }
    expect(q.isHidden('a')).toBe(true)
    ops.frame++
    q.beginFrame(cam, f * 16, { ...state, mode: 'tp' })
    expect(q.player('a', far, null, null)).toBe(false)
    expect(q.lastReset).toBe('mode')
    expect(q.resets).toBe(1)
  })

  it('a followed-player change resets, published as lastReset pov', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    let f = 0
    const state = { mode: 'fp', view: '3d', povXuid: 'x', attached: true }
    for (; f < 10; f++) {
      ops.frame++
      q.beginFrame(cam, f * 16, state)
      q.player('a', far, null, null)
      q.endFrame()
      drawArmed(q, ['a'])
    }
    expect(q.isHidden('a')).toBe(true)
    ops.frame++
    q.beginFrame(cam, f * 16, { ...state, povXuid: 'y' })
    expect(q.player('a', far, null, null)).toBe(false)
    expect(q.lastReset).toBe('pov')
  })

  it('a free camera keeps everyone visible while moving and for FREE_CAMERA_SETTLE_FRAMES after it stops, then resumes hiding', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    const freeState = { mode: 'free', view: '3d', povXuid: null, attached: false }
    let f = 0
    // Moving every frame: never hides, and each frame's reset is published as 'free-camera'.
    for (let k = 0; k < 6; k++, f++) {
      cam.position.x += 0.5
      cam.updateMatrixWorld()
      ops.frame++
      q.beginFrame(cam, f * 16, freeState)
      expect(q.player('a', far, null, null)).toBe(false)
      q.endFrame()
      drawArmed(q, ['a'])
    }
    expect(q.lastReset).toBe('free-camera')
    // The camera stops: still visible for FREE_CAMERA_SETTLE_FRAMES more frames, then hides
    // after HIDE_AFTER_RESULTS fresh blocked answers.
    const results: boolean[] = []
    for (let k = 0; k < FREE_CAMERA_SETTLE_FRAMES + HIDE_AFTER_RESULTS + 2; k++, f++) {
      ops.frame++
      q.beginFrame(cam, f * 16, freeState)
      results.push(q.player('a', far, null, null))
      q.endFrame()
      drawArmed(q, ['a'])
    }
    expect(results.slice(0, FREE_CAMERA_SETTLE_FRAMES).every((h) => !h)).toBe(true)
    expect(results[results.length - 1]).toBe(true)
  })

  it('an attached camera (fp/tp) moving does not reset on that account alone', () => {
    const ops = new FakeQueries()
    const q = new PlayerQueries(ops)
    const cam = camera()
    const state = { mode: 'tp', view: '3d', povXuid: 'x', attached: true }
    let f = 0
    for (; f < 10; f++) {
      cam.position.x += 0.01 // small, deliberate motion: below CUT_DISTANCE and FREE_CAMERA_MOVE_EPSILON is not the gate here
      cam.updateMatrixWorld()
      ops.frame++
      q.beginFrame(cam, f * 16, state)
      q.player('a', far, null, null)
      q.endFrame()
      drawArmed(q, ['a'])
    }
    expect(q.isHidden('a')).toBe(true) // attached motion alone never triggers the free-camera rule
  })
})
