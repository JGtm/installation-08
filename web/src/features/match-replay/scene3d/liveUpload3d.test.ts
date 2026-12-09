// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { InstancePool } from './actionKit'
import { markLive, MAX_PENDING, setLiveUploads } from './liveUpload3d'
import { PERF_TOGGLES_DEFAULT, readPerfToggles, type PerfToggles } from './perfToggles3d'

describe('the liveUploads knob', () => {
  it('is on by default and read from the console', () => {
    expect(PERF_TOGGLES_DEFAULT.liveUploads).toBe(true)
    const out = { ...PERF_TOGGLES_DEFAULT } as PerfToggles
    expect(readPerfToggles({ liveUploads: false }, out).liveUploads).toBe(false)
    expect(readPerfToggles({}, out).liveUploads).toBe(true)
  })
})

/** uploaded: the ranges three would upload at the next draw, then clears them as three does. */
function uploaded(a: THREE.BufferAttribute): { start: number; count: number }[] {
  const r = a.updateRanges.map((x) => ({ start: x.start, count: x.count }))
  a.clearUpdateRanges()
  return r
}

function attr(items: number, size: number): THREE.BufferAttribute {
  return new THREE.BufferAttribute(new Float32Array(items * size), size)
}

describe('markLive', () => {
  it('uploads nothing while the live front is empty', () => {
    const a = attr(8, 4)
    expect(markLive(a, 0)).toBe(false)
    expect(a.version).toBe(0)
    expect(a.updateRanges).toEqual([])
  })

  it('takes the whole array once, then only what changed in the live front', () => {
    const a = attr(8, 4)
    a.setXYZW(0, 1, 2, 3, 4)
    expect(markLive(a, 1)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 0, count: 32 }])
    const v = a.version
    // Nothing changed: no upload, no version bump.
    expect(markLive(a, 1)).toBe(false)
    expect(a.version).toBe(v)
    // Grows 1 -> 3: items 1 and 2 are new.
    a.setXYZW(1, 5, 5, 5, 5)
    a.setXYZW(2, 6, 6, 6, 6)
    expect(markLive(a, 3)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 4, count: 8 }])
    // One value in the middle: one element.
    a.setY(1, 7)
    expect(markLive(a, 3)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 5, count: 1 }])
  })

  it('ignores changes past the live front and uploads them when the front grows over them', () => {
    const a = attr(8, 2)
    a.setXY(0, 1, 1)
    markLive(a, 1); uploaded(a)
    a.setXY(4, 9, 9) // past the front: not drawn
    expect(markLive(a, 1)).toBe(false)
    expect(markLive(a, 5)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 8, count: 2 }])
  })

  it('tells -0 from 0 and NaN from itself by bits', () => {
    const a = attr(2, 1)
    a.setX(0, 0)
    markLive(a, 2); uploaded(a)
    a.setX(0, -0)
    expect(markLive(a, 2)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 0, count: 1 }])
    a.setX(1, NaN)
    markLive(a, 2); uploaded(a)
    expect(markLive(a, 2)).toBe(false)
  })

  it('takes the whole array again after an upload it did not queue', () => {
    const a = attr(4, 1)
    a.setX(0, 1)
    markLive(a, 1); uploaded(a)
    a.setX(3, 5)
    a.needsUpdate = true // someone else's full upload
    expect(markLive(a, 1)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 0, count: 4 }])
  })

  it('keeps ranges pending from a frame that was not drawn, folding them past MAX_PENDING', () => {
    const a = attr(64, 1)
    a.setX(0, 1)
    markLive(a, 1); uploaded(a)
    for (let i = 0; i < MAX_PENDING + 2; i++) {
      a.setX(2 * i, 100 + i)
      markLive(a, 64) // not drawn: three never clears the ranges
    }
    expect(a.updateRanges.length).toBeLessThanOrEqual(MAX_PENDING)
    const r = uploaded(a)
    const lo = Math.min(...r.map((x) => x.start)), hi = Math.max(...r.map((x) => x.start + x.count))
    expect(lo).toBe(0)
    expect(hi).toBe(2 * (MAX_PENDING + 1) + 1)
  })

  it('off (the liveUploads knob): the whole array every call; back on: one full upload, then ranges', () => {
    const a = attr(8, 1)
    a.setX(0, 1)
    markLive(a, 1); uploaded(a)
    a.addUpdateRange(3, 1) // a range still pending from the on path
    try {
      setLiveUploads(false)
      const v = a.version
      expect(markLive(a, 1)).toBe(true) // unchanged, still uploaded: the old path
      expect(a.version).toBe(v + 1)
      expect(a.updateRanges).toEqual([]) // no range: three uploads the whole array
      expect(markLive(a, 0)).toBe(true)
      expect(a.updateRanges).toEqual([])
      a.setX(5, 9)
    } finally {
      setLiveUploads(true)
    }
    expect(markLive(a, 1)).toBe(true) // back on: whole array once, fresh shadow
    expect(uploaded(a)).toEqual([{ start: 0, count: 8 }])
    expect(markLive(a, 8)).toBe(false) // the shadow took item 5's new value
    a.setX(2, 4)
    expect(markLive(a, 8)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 2, count: 1 }])
  })

  it('works on an index (Uint32)', () => {
    const a = new THREE.BufferAttribute(new Uint32Array(12), 1)
    a.array.set([0, 1, 2, 2, 1, 3])
    markLive(a, 6); uploaded(a)
    a.array.set([4, 5, 6, 6, 5, 7], 6)
    expect(markLive(a, 12)).toBe(true)
    expect(uploaded(a)).toEqual([{ start: 6, count: 6 }])
  })
})

describe('InstancePool uploads only its live instances', () => {
  const pos = new THREE.Vector3()
  const color = new THREE.Color(1, 0, 0)
  function frame(pool: InstancePool, n: number): void {
    pool.begin()
    for (let i = 0; i < n; i++) pool.add(pos.set(i + 1, 0, 0), null, 2, color)
    pool.end()
  }

  it('goes 0 -> n -> m < n -> 0 with matching counts and ranges', () => {
    const pool = new InstancePool(new THREE.Object3D(), new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 16)
    const m = pool.mesh.instanceMatrix, c = pool.mesh.instanceColor!
    uploaded(m); uploaded(c)
    const v0 = m.version
    frame(pool, 0)
    expect(pool.mesh.count).toBe(0)
    expect(m.version).toBe(v0)

    frame(pool, 4) // first upload: the whole array once
    expect(pool.mesh.count).toBe(4)
    expect(uploaded(m)).toEqual([{ start: 0, count: 16 * 16 }])
    expect(uploaded(c)).toEqual([{ start: 0, count: 16 * 3 }])

    frame(pool, 6) // two more instances: their matrices and colors only
    expect(pool.mesh.count).toBe(6)
    // Instance 5's last three elements (translation y, z and w: 0, 0, 1) equal the identity the
    // GPU already holds, so the range ends before them.
    expect(uploaded(m)).toEqual([{ start: 4 * 16, count: 2 * 16 - 3 }])
    // three fills instanceColor with white: instance 4's red channel already matches.
    expect(uploaded(c)).toEqual([{ start: 4 * 3 + 1, count: 2 * 3 - 1 }])

    const v = m.version
    frame(pool, 6) // the same frame again: nothing
    expect(m.version).toBe(v)
    expect(m.updateRanges).toEqual([])

    frame(pool, 2) // shrinks: the count stops the draw, the first two did not change
    expect(pool.mesh.count).toBe(2)
    expect(m.version).toBe(v)

    frame(pool, 0)
    expect(pool.mesh.count).toBe(0)
    expect(m.version).toBe(v)

    frame(pool, 6) // grows back over what the GPU still holds: nothing differs
    expect(pool.mesh.count).toBe(6)
    expect(m.version).toBe(v)
  })
})
