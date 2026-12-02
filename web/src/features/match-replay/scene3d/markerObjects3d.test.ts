// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'

import { dropTriangles, markerBoxes } from './markerObjects3d'

/** Two triangles: one around (1, 2, 3) in game axes, the other far away. */
function geometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  // three axes: game (x, y, z) = three (x, z, -y).
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    1, 3, -2, 1.1, 3, -2, 1, 3.1, -2,
    9, 9, 9, 9.1, 9, 9, 9, 9.1, 9,
  ], 3))
  g.setIndex([0, 1, 2, 3, 4, 5])
  return g
}

describe('markerBoxes', () => {
  it('keeps only marker types, signed or not', () => {
    const boxes = markerBoxes([
      { index: 1, type: -381729683, min: [0, 0, 0], max: [1, 1, 1] },
      { index: 2, type: 0xe93f446d, min: [0, 0, 0], max: [1, 1, 1] },
      { index: 3, type: 42, min: [0, 0, 0], max: [1, 1, 1] },
    ])
    expect(boxes).toHaveLength(2)
  })

  it('keeps the weapon rack, whose real kit the layer draws', () => {
    expect(markerBoxes([{ index: 1, type: 1649659840, min: [0, 0, 0], max: [1, 1, 1] }])).toEqual([])
  })

  it('returns an empty list with no table', () => {
    expect(markerBoxes(undefined)).toEqual([])
  })
})

describe('dropTriangles', () => {
  it('removes the triangle inside the marker box and keeps the others', () => {
    const g = geometry()
    const boxes = markerBoxes([{ index: 1, type: -381729683, min: [0.9, 1.9, 2.9], max: [1.2, 2.1, 3.2] }])
    expect(dropTriangles(g, new THREE.Matrix4(), boxes)).toBe(1)
    expect(Array.from(g.index!.array)).toEqual([3, 4, 5])
  })

  it('touches nothing with no box', () => {
    const g = geometry()
    expect(dropTriangles(g, new THREE.Matrix4(), [])).toBe(0)
    expect(g.index!.count).toBe(6)
  })

  /** The previous pass, kept as the reference: each vertex through the accessors, once per box. */
  function previousDrop(geometry: THREE.BufferGeometry, world: THREE.Matrix4, boxes: readonly THREE.Box3[]): number[] {
    const index = geometry.index!
    const position = geometry.getAttribute('position')
    const p = new THREE.Vector3()
    const inside = (i: number, box: THREE.Box3): boolean => {
      p.fromBufferAttribute(position, i).applyMatrix4(world)
      return box.containsPoint(p.set(p.x, -p.z, p.y))
    }
    const kept: number[] = []
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)]
      if (boxes.some((box) => inside(a, box) && inside(b, box) && inside(c, box))) continue
      kept.push(a, b, c)
    }
    return kept
  }

  /**
   * A placed surface over part of a shared buffer: small triangles scattered in a 20 u cube, some
   * wholly inside one of several marker boxes, some across a box's side, most outside every box.
   */
  function scattered(make: (xyz: Float32Array) => THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
    const xyz = new Float32Array(3 * 3000)
    let s = 3
    const next = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
    for (let v = 0; v < 3000; v += 3) {
      const [x, y, z] = [next() * 20 - 10, next() * 20 - 10, next() * 20 - 10]
      for (let k = 0; k < 3; k++) xyz.set([x + next() * 0.6, y + next() * 0.6, z + next() * 0.6], (v + k) * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', make(xyz))
    g.setIndex(Array.from({ length: 2400 }, (_, i) => i + 300))
    return g
  }
  const world = new THREE.Matrix4().compose(new THREE.Vector3(1.5, -0.25, 3), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.7, 0.2)), new THREE.Vector3(1.25, 0.8, 1.1))
  const boxes = markerBoxes(Array.from({ length: 12 }, (_, i) => ({ index: i, type: 0xe93f446d, min: [i - 8, -6 + i * 0.5, -4], max: [i - 5, -2 + i * 0.5, 3] })))

  it('drops exactly what the per-box pass dropped, reading each vertex at most once per triangle', () => {
    const interleave = (xyz: Float32Array) => {
      const data = new Float32Array((xyz.length / 3) * 4)
      for (let i = 0; i < xyz.length / 3; i++) data.set(xyz.subarray(i * 3, i * 3 + 3), i * 4 + 1)
      return new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(data, 4), 3, 1)
    }
    const makers = [(xyz: Float32Array) => new THREE.BufferAttribute(xyz, 3), interleave, (xyz: Float32Array) => new THREE.BufferAttribute(new Float64Array(xyz), 3)]
    for (const make of makers) {
      const want = previousDrop(scattered(make), world, boxes)
      expect(want.length).toBeGreaterThan(0)
      expect(want.length).toBeLessThan(2400 - 30) // some triangles dropped, some of them only partly inside
      const g = scattered(make)
      const apply = vi.spyOn(THREE.Vector3.prototype, 'applyMatrix4')
      try {
        expect(dropTriangles(g, world, boxes)).toBe((2400 - want.length) / 3)
        expect(Array.from(g.index!.array)).toEqual(want)
        // Read from the array (float32), or through the accessors at most three times a triangle.
        expect(apply.mock.calls.length).toBeLessThanOrEqual(make === makers[2] ? 2400 : 0)
      } finally {
        apply.mockRestore()
      }
    }
  })
})
