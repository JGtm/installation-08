// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  CAPSULE_POINT_COUNT, HIDE_AFTER_FRAMES, JITTER_PHASES, OcclusionTrack, resetCensusSums, SAMPLE_BOTTOM, SAMPLE_HALF_WIDTH,
  SAMPLE_TOP, samplePoints, SHOW_HOLD_FRAMES, VISIBLE_TEST_EVERY, weaponFarEnd,
  type OcclusionCensus, type OcclusionRayStats, type SightCastFn,
} from './playerOcclusion3d'
import { HEAD_TOP } from './body3d'

function freshPoints(n = CAPSULE_POINT_COUNT): THREE.Vector3[] {
  return Array.from({ length: n }, () => new THREE.Vector3())
}

function freshStats(): OcclusionRayStats {
  return { rays: 0, casts: 0 }
}

/** A wall: the triangle x = 5, spanning y and z from -100 to 100 (two triangles would be a quad; one is enough here). */
function writeWall(tri: THREE.Triangle, x = 5): void {
  tri.a.set(x, -100, -100)
  tri.b.set(x, 100, -100)
  tri.c.set(x, 0, 200)
}

/** A cast that records each call and blocks (writing a wall at x = 5) while `blocks(i)` says so for the call's point. */
function recordingCast(blocks: (target: THREE.Vector3) => boolean, calls: THREE.Vector3[]): SightCastFn {
  return (from, dir, length, triangle) => {
    const target = from.clone().addScaledVector(dir, length)
    calls.push(target)
    if (!blocks(target)) return null
    writeWall(triangle)
    return { point: new THREE.Vector3(), normal: new THREE.Vector3() }
  }
}

const eye = new THREE.Vector3(0, 0, 0)
/** Points beyond the wall at x = 5 (every one blocked by it). */
const behind = [new THREE.Vector3(10, 0, 0), new THREE.Vector3(10, 1, 0), new THREE.Vector3(10, 0, 1)]

describe('samplePoints', () => {
  it('brackets the body: lowest at the feet, highest above the head, sides on both sides of the right axis', () => {
    const root = new THREE.Vector3(5, 10, -3)
    const right = new THREE.Vector3(1, 0, 0)
    const up = new THREE.Vector3(0, 1, 0)
    const out = freshPoints()
    samplePoints(root, right, up, 0, out)

    const ys = out.map((p) => p.y - root.y)
    expect(Math.min(...ys)).toBeLessThanOrEqual(0) // the lowest point sits at or below the feet
    expect(Math.max(...ys)).toBeGreaterThan(HEAD_TOP) // the highest point sits above the head

    const xs = out.map((p) => p.x - root.x)
    expect(xs.some((x) => x > 0)).toBe(true)
    expect(xs.some((x) => x < 0)).toBe(true)
    for (const p of out) expect(p.z).toBeCloseTo(root.z, 6)
  })

  it('offsets the side points along whatever right axis is given, not a fixed world axis', () => {
    const out = freshPoints()
    for (let phase = 0; phase < JITTER_PHASES; phase++) {
      samplePoints(new THREE.Vector3(), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), phase, out)
      for (const p of out) expect(p.x).toBeCloseTo(0, 6)
      expect(out.some((p) => p.z > 0)).toBe(true)
      expect(out.some((p) => p.z < 0)).toBe(true)
    }
  })

  it('every jitter phase stays inside the enlarged capsule, and the phases differ', () => {
    const root = new THREE.Vector3(1, 2, 3)
    const right = new THREE.Vector3(1, 0, 0)
    const up = new THREE.Vector3(0, 1, 0)
    const phases: THREE.Vector3[][] = []
    for (let phase = 0; phase < JITTER_PHASES; phase++) {
      const out = freshPoints()
      samplePoints(root, right, up, phase, out)
      for (const p of out) {
        expect(Math.abs(p.x - root.x)).toBeLessThanOrEqual(SAMPLE_HALF_WIDTH + 1e-9)
        expect(p.y - root.y).toBeGreaterThanOrEqual(SAMPLE_BOTTOM - 1e-9)
        expect(p.y - root.y).toBeLessThanOrEqual(SAMPLE_TOP + 1e-9)
      }
      phases.push(out)
    }
    for (let a = 0; a < JITTER_PHASES; a++) {
      for (let b = a + 1; b < JITTER_PHASES; b++) {
        const same = phases[a].every((p, i) => p.distanceTo(phases[b][i]) < 1e-6)
        expect(same).toBe(false)
      }
    }
    // Over a cycle the points take about four times as many distinct places as one phase does.
    const places = new Set(phases.flat().map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`))
    expect(places.size).toBeGreaterThanOrEqual(3 * CAPSULE_POINT_COUNT)
  })
})

describe('weaponFarEnd', () => {
  it('is the +X end of the model meshes, in the model frame, through nested transforms', () => {
    const model = new THREE.Group()
    model.position.set(100, 100, 100) // the model's own placement does not count
    const inner = new THREE.Group()
    inner.position.set(0.1, 0, 0)
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 0.1), new THREE.MeshBasicMaterial())
    barrel.position.set(0.3, 0.02, 0)
    inner.add(barrel)
    model.add(inner)
    const far = weaponFarEnd(model)
    expect(far?.x).toBeCloseTo(0.7, 6) // 0.1 + 0.3 + 0.3
    expect(far?.y).toBeCloseTo(0.02, 6)
    expect(far?.z).toBeCloseTo(0, 6)
    expect(weaponFarEnd(new THREE.Group())).toBeNull()
  })
})

describe('OcclusionTrack cached blocker', () => {
  it('blocks without a cast while the cached triangle still intersects the segment', () => {
    const track = new OcclusionTrack(0)
    const calls: THREE.Vector3[] = []
    const cast = recordingCast(() => true, calls)
    const stats = freshStats()
    track.step(eye, behind, behind.length, cast, 'k', 0, stats)
    expect(stats.casts).toBe(3) // first frame: every point cast, every hit cached
    const next = freshStats()
    track.step(eye, behind, behind.length, cast, 'k', 1, next)
    expect(track.blockedNow).toBe(true)
    expect(next.rays).toBe(3)
    expect(next.casts).toBe(0) // the wall is re-tested, no cast
  })

  it('falls back to a cast when the cached triangle no longer blocks, and caches the new hit', () => {
    const track = new OcclusionTrack(0)
    const calls: THREE.Vector3[] = []
    const cast = recordingCast(() => true, calls)
    track.step(eye, behind, behind.length, cast, 'k', 0, freshStats())
    // The points move in front of the wall (x = 3): the cached wall at x = 5 lies beyond them.
    const front = behind.map((p) => p.clone().setX(3))
    let wallX = 2 // the new blocker the cast reports
    const moved: SightCastFn = (_from, _dir, _length, triangle) => {
      writeWall(triangle, wallX)
      return { point: new THREE.Vector3(), normal: new THREE.Vector3() }
    }
    const s1 = freshStats()
    track.step(eye, front, front.length, moved, 'k', 1, s1)
    expect(s1.casts).toBe(3) // every cached wall missed: cast again
    expect(track.blockedNow).toBe(true)
    wallX = 99 // a later cast would report a wall that does not block; the cache must not need it
    const s2 = freshStats()
    track.step(eye, front, front.length, moved, 'k', 2, s2)
    expect(s2.casts).toBe(0) // the new hit (x = 2) replaced the old one and blocks
  })

  it('drops the cached blockers when the caster changes', () => {
    const track = new OcclusionTrack(0)
    const cast = recordingCast(() => true, [])
    track.step(eye, behind, behind.length, cast, 'a', 0, freshStats())
    const s = freshStats()
    track.step(eye, behind, behind.length, cast, 'b', 1, s)
    expect(s.casts).toBe(3)
  })

  it('a cast that misses clears the point: the player is not blocked', () => {
    const track = new OcclusionTrack(0)
    const cast = recordingCast((t) => t.y < 0.5, []) // the second point is clear
    track.step(eye, behind, behind.length, cast, 'k', 0, freshStats())
    expect(track.blockedNow).toBe(false)
    expect(track.lastClear).toBe(1)
  })
})

describe('OcclusionTrack visible path and stagger', () => {
  it('casts the last clear point first: a visible player costs one ray', () => {
    const track = new OcclusionTrack(0)
    const calls: THREE.Vector3[] = []
    const cast = recordingCast((t) => t.z < 0.5, calls) // only the third point is clear
    track.step(eye, behind, behind.length, cast, 'k', 0, freshStats())
    expect(track.lastClear).toBe(2)
    calls.length = 0
    const s = freshStats()
    track.step(eye, behind, behind.length, cast, 'k', VISIBLE_TEST_EVERY, s)
    expect(s.rays).toBe(1)
    expect(calls).toHaveLength(1)
    expect(calls[0].z).toBeGreaterThan(0.5) // the third point, cast first
  })

  it('tests a visible player every VISIBLE_TEST_EVERY frames, by its slot, and a blocked-streak player every frame', () => {
    expect(VISIBLE_TEST_EVERY).toBe(3)
    const clear: SightCastFn = () => null
    for (let slot = 0; slot < VISIBLE_TEST_EVERY; slot++) {
      const track = new OcclusionTrack(slot)
      const tested: number[] = []
      for (let f = 0; f < 9; f++) {
        track.step(eye, behind, behind.length, clear, 'k', f, freshStats())
        if (track.testedNow) tested.push(f)
      }
      expect(tested).toHaveLength(3)
      for (const f of tested) expect((f + slot) % VISIBLE_TEST_EVERY).toBe(0)
    }
    // Slots differ: the work spreads over the frames.
    const firsts = [0, 1, 2].map((slot) => {
      const t = new OcclusionTrack(slot)
      for (let f = 0; f < 3; f++) if (t.wantsTest(f)) return f
      return -1
    })
    expect(new Set(firsts).size).toBe(3)

    const blocked = recordingCast(() => true, [])
    const track = new OcclusionTrack(0)
    track.step(eye, behind, behind.length, blocked, 'k', 0, freshStats()) // tested on its slot: the streak starts
    for (let f = 1; f < 7; f++) {
      track.step(eye, behind, behind.length, blocked, 'k', f, freshStats())
      expect(track.testedNow).toBe(true)
    }
  })
})

describe('OcclusionTrack debounce', () => {
  it('hides only after HIDE_AFTER_FRAMES (two jitter cycles) consecutive blocked frames', () => {
    expect(HIDE_AFTER_FRAMES).toBe(8)
    expect(HIDE_AFTER_FRAMES).toBeGreaterThanOrEqual(2 * JITTER_PHASES)
    const track = new OcclusionTrack()
    for (let i = 0; i < HIDE_AFTER_FRAMES - 1; i++) expect(track.update(true)).toBe(false)
    expect(track.update(true)).toBe(true)
  })

  it('shows again on the first clear frame, and is not hidden again for SHOW_HOLD_FRAMES frames', () => {
    expect(SHOW_HOLD_FRAMES).toBe(30)
    const track = new OcclusionTrack()
    for (let i = 0; i < HIDE_AFTER_FRAMES; i++) track.update(true)
    expect(track.hidden).toBe(true)
    expect(track.update(false)).toBe(false) // shown: the hold's first frame
    let shown = 1
    while (!track.update(true)) shown++
    expect(shown).toBe(SHOW_HOLD_FRAMES) // blocked from the frame after, it hides once the hold has run out
  })

  it('restarts after leaving the frustum (reset)', () => {
    const track = new OcclusionTrack()
    for (let i = 0; i < HIDE_AFTER_FRAMES; i++) track.update(true)
    track.reset()
    expect(track.hidden).toBe(false)
    expect(track.update(true)).toBe(false)
  })

  it('a frame not tested keeps the streak, and a partly clear frame ends it', () => {
    const track = new OcclusionTrack()
    for (let i = 0; i < HIDE_AFTER_FRAMES - 1; i++) track.update(true)
    expect(track.update(null)).toBe(false)
    expect(track.streak).toBe(HIDE_AFTER_FRAMES - 1)
    expect(track.update(false)).toBe(false)
    expect(track.streak).toBe(0)
  })

  it('never reports a player hidden while any point is clear, however long it runs', () => {
    const cast = recordingCast((t) => t.y < 0.5, []) // one point always clear
    const track = new OcclusionTrack(0)
    for (let f = 0; f < 100; f++) expect(track.step(eye, behind, behind.length, cast, 'k', f, freshStats())).toBe(false)
  })

  it('hides a fully blocked player HIDE_AFTER_FRAMES frames after its first test', () => {
    const cast = recordingCast(() => true, [])
    const track = new OcclusionTrack(0)
    const hiddenAt: number[] = []
    for (let f = 0; f < 20; f++) if (track.step(eye, behind, behind.length, cast, 'k', f, freshStats())) hiddenAt.push(f)
    expect(hiddenAt[0]).toBe(HIDE_AFTER_FRAMES - 1)
  })
})

describe('resetCensusSums', () => {
  it('puts the frames and every running total back to zero, the per-frame fields untouched', () => {
    const c: OcclusionCensus = {
      inView: 5, hidden: 3, blockedNow: 3, rays: 20, casts: 4, ms: 1, glassBlocks: false,
      frames: 9, sumInView: 40, sumHidden: 20, sumRays: 100, sumCasts: 30, sumMs: 8,
    }
    resetCensusSums(c)
    expect(c).toMatchObject({ frames: 0, sumInView: 0, sumHidden: 0, sumRays: 0, sumCasts: 0, sumMs: 0, inView: 5, rays: 20 })
  })
})
