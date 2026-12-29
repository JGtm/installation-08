// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { exactBounds } from './exactBounds3d'

/** A repeatable run of numbers in -1 to 1. */
function numbers(n: number, seed = 7): number[] {
  let s = seed
  return Array.from({ length: n }, () => { s = (s * 16807) % 2147483647; return (s / 2147483647) * 2 - 1 })
}

function meshOf(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.Mesh {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', position)
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
}

/** `parts` in a turned, scaled group inside another, as a weapon's model is. */
function modelOf(...parts: THREE.Object3D[]): THREE.Object3D {
  const inner = new THREE.Group()
  inner.position.set(0.3, -0.2, 0.7)
  inner.rotation.set(0.4, 1.1, -0.6)
  inner.scale.set(1.5, 0.5, 2)
  parts.forEach((p, i) => { p.position.set(i * 0.4, 0.1, -i); p.rotation.y = i })
  inner.add(...parts)
  const model = new THREE.Group()
  model.rotation.x = Math.PI / 2
  model.scale.setScalar(0.35)
  model.add(inner)
  return model
}

describe('exactBounds', () => {
  const floats = () => meshOf(new THREE.BufferAttribute(new Float32Array(numbers(300)), 3))
  const shorts = () => meshOf(new THREE.BufferAttribute(Int16Array.from(numbers(300, 11), (v) => Math.round(v * 32767)), 3, true))
  const raw = () => meshOf(new THREE.BufferAttribute(Int16Array.from(numbers(300, 13), (v) => Math.round(v * 40)), 3))
  const packed = () => meshOf(new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(Uint16Array.from(numbers(800, 17), (v) => Math.round((v + 1) * 32767)), 8), 3, 4, true))
  const repeated = () => {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2)
    mesh.setMatrixAt(0, new THREE.Matrix4())
    mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(4, 0, 0))
    return mesh
  }
  const bent = () => {
    const mesh = floats()
    mesh.geometry.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(numbers(300, 19)), 3)]
    mesh.updateMorphTargets()
    mesh.morphTargetInfluences![0] = 0.8
    return mesh
  }

  it.each([['floats', floats], ['normalized shorts', shorts], ['plain shorts', raw], ['interleaved', packed], ['instanced', repeated], ['morphed', bent]] as const)('is three\'s precise box: %s', (_, make) => {
    const model = modelOf(make(), make())
    model.updateMatrixWorld(true)
    const want = new THREE.Box3().setFromObject(model, true)
    const got = exactBounds(model)
    expect(want.isEmpty()).toBe(false)
    expect(got.min.toArray()).toEqual(want.min.toArray())
    expect(got.max.toArray()).toEqual(want.max.toArray())
  })

  it('takes every part of a mixed model, and the children of a part left to three', () => {
    const parent = repeated()
    const child = floats()
    child.position.set(9, 0, 0)
    parent.add(child)
    const model = modelOf(parent, shorts())
    const want = new THREE.Box3().setFromObject(model, true)
    const got = exactBounds(model)
    expect(got.min.toArray()).toEqual(want.min.toArray())
    expect(got.max.toArray()).toEqual(want.max.toArray())
    expect(parent.children).toEqual([child])
  })

  it('is empty for a model that draws nothing', () => {
    expect(exactBounds(new THREE.Group()).isEmpty()).toBe(true)
  })
})
