// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { warmDrawn } from './compileReady3d'
import { Shroud3d } from './shroud3d'

describe('Shroud3d.prepare', () => {
  it('makes one hidden bubble face at load, drawn by the warm-up, once', () => {
    const parent = new THREE.Group()
    const shroud = new Shroud3d(parent)
    shroud.prepare(null)
    shroud.prepare(null)
    expect(parent.children).toHaveLength(1)
    const face = parent.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
    expect(face.visible).toBe(false)
    expect(face.material).toBeInstanceOf(THREE.ShaderMaterial)
    expect(face.material.uniforms.uMidMask).toBeDefined()
    expect(warmDrawn.has(face)).toBe(true)
    // The frame's end leaves it hidden while no bubble is shown.
    shroud.begin()
    shroud.end()
    expect(face.visible).toBe(false)
    shroud.dispose()
  })
})
