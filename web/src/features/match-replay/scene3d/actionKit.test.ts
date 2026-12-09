// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { InstancePool, SegmentPool } from './actionKit'
import { warmDrawn } from './compileReady3d'
import { warmDrawnOf, withOneInstance } from './warmup3d'

describe('actionKit pools', () => {
  it('register their mesh for the warm-up, which draws each empty one at one degenerate instance', () => {
    const scene = new THREE.Scene()
    const instances = new InstancePool(scene, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 8)
    const segments = new SegmentPool(scene, new THREE.MeshBasicMaterial(), 8)
    expect(warmDrawn.has(instances.mesh)).toBe(true)
    expect(warmDrawn.has(segments.mesh)).toBe(true)
    expect(warmDrawnOf(scene)).toEqual([instances.mesh, segments.mesh])

    const drawn: number[] = []
    const scale = new THREE.Vector3()
    withOneInstance(warmDrawnOf(scene), () => {
      for (const pool of [instances, segments]) {
        drawn.push(pool.mesh.count)
        const m = new THREE.Matrix4()
        pool.mesh.getMatrixAt(0, m)
        expect(scale.setFromMatrixScale(m).length()).toBe(0)
      }
    })
    expect(drawn).toEqual([1, 1])
    expect(instances.mesh.count).toBe(0)
    expect(segments.mesh.count).toBe(0)
    instances.dispose()
    segments.dispose()
  })
})
