// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vertexRead3d.test.ts — the direct read of float32 positions: which attributes take it, and the
 * passes that use it (`tightenBounds`, `splitByProbe`) giving exactly what three's accessors give.
 * The accessor path is driven with the same coordinates held in a float64 array, which
 * `float32Positions` refuses: same numbers, read the old way.
 */
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { tightenBounds } from './mapModel'
import { splitByProbe } from './probes3d'
import { float32Positions, plainIndex } from './vertexRead3d'

/** Deterministic coordinates in [-50, 50). */
function coordinates(count: number, seed = 7): Float32Array {
  const out = new Float32Array(count)
  let s = seed
  for (let i = 0; i < count; i++) {
    s = (s * 1103515245 + 12345) % 2147483648
    out[i] = (s / 2147483648) * 100 - 50
  }
  return out
}

/** An index over a part of the vertices only, as a map surface over its shared buffer. */
function partialIndex(vertices: number): number[] {
  const index: number[] = []
  for (let i = 0; i + 2 < vertices / 2; i += 3) index.push(i + 2, i, i + 1)
  return index
}

function geometryWith(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', position)
  g.setIndex(index)
  return g
}

/** The same vertices, x y z interleaved after three other floats per vertex. */
function interleaved(xyz: Float32Array): THREE.InterleavedBufferAttribute {
  const n = xyz.length / 3
  const data = new Float32Array(n * 6)
  for (let i = 0; i < n; i++) {
    data[i * 6] = -1
    data[i * 6 + 1] = -2
    data[i * 6 + 2] = -3
    data.set(xyz.subarray(i * 3, i * 3 + 3), i * 6 + 3)
  }
  return new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(data, 6), 3, 3)
}

function bounds(g: THREE.BufferGeometry) {
  tightenBounds(g)
  return { min: g.boundingBox!.min.toArray(), max: g.boundingBox!.max.toArray(), center: g.boundingSphere!.center.toArray(), radius: g.boundingSphere!.radius }
}

describe('float32Positions', () => {
  it('reads a plain or interleaved float32 attribute, and nothing whose accessors convert', () => {
    const xyz = coordinates(30)
    expect(float32Positions(new THREE.BufferAttribute(xyz, 3))).toEqual({ array: xyz, stride: 3, offset: 0 })
    const inter = interleaved(xyz)
    expect(float32Positions(inter)).toEqual({ array: inter.data.array, stride: 6, offset: 3 })
    expect(float32Positions(new THREE.BufferAttribute(xyz, 3, true))).toBeNull()
    expect(float32Positions(new THREE.BufferAttribute(new Int16Array(30), 3))).toBeNull()
    expect(float32Positions(new THREE.Float16BufferAttribute(xyz, 3))).toBeNull()
    expect(float32Positions(new THREE.BufferAttribute(new Float64Array(xyz), 3))).toBeNull()
  })

  it('reads an index directly only when getX returns its elements', () => {
    expect(plainIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1))).toEqual(new Uint32Array([0, 1, 2]))
    expect(plainIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 3]), 2))).toBeNull()
    expect(plainIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1, true))).toBeNull()
  })
})

describe('tightenBounds read from the array', () => {
  const xyz = coordinates(3 * 3000)
  const index = partialIndex(3000)
  const reference = bounds(geometryWith(new THREE.BufferAttribute(new Float64Array(xyz), 3), index))

  it('gives the accessors\' box and sphere to the bit, plain or interleaved', () => {
    expect(bounds(geometryWith(new THREE.BufferAttribute(xyz, 3), index))).toEqual(reference)
    expect(bounds(geometryWith(interleaved(xyz), index))).toEqual(reference)
  })

  it('still reads a normalized attribute through its accessors', () => {
    const shorts = new Int16Array([0, 0, 0, 32767, 0, 0, 0, 16384, -32767])
    const got = bounds(geometryWith(new THREE.BufferAttribute(shorts, 3, true), [0, 1, 2]))
    expect(got.min).toEqual([0, 0, -1])
    expect(got.max).toEqual([1, 16384 / 32767, 0])
  })
})

describe('splitByProbe read from the array', () => {
  it('gives the accessors\' shares, plain or interleaved', () => {
    const xyz = coordinates(3 * 3000, 11)
    const index = partialIndex(3000)
    const probes = [new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 5, 20), new THREE.Vector3(0, -10, 30)]
    const material = new THREE.MeshBasicMaterial()
    const mesh = (position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
      const m = new THREE.Mesh(geometryWith(position, index), material)
      m.position.set(3, -1, 2)
      m.rotation.set(0.3, 0.2, 0.1)
      return m
    }
    const reference = splitByProbe(mesh(new THREE.BufferAttribute(new Float64Array(xyz), 3)), probes)
    expect(reference.length).toBeGreaterThan(1)
    expect(splitByProbe(mesh(new THREE.BufferAttribute(xyz, 3)), probes)).toEqual(reference)
    expect(splitByProbe(mesh(interleaved(xyz)), probes)).toEqual(reference)
  })
})
