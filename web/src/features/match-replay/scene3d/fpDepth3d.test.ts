// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { FP_SQUISH_DEFINE, FP_SQUISH_MARK, fpClipZ, fpWindowDepth, installFirstPersonSquish, squishFirstPersonIn, squishVertexSource } from './fpDepth3d'

describe('first-person depth squish', () => {
  it('keeps the near plane and maps the far plane to 85% (the last 15% left to the world)', () => {
    expect(fpWindowDepth(0)).toBe(0)
    expect(fpWindowDepth(1)).toBeCloseTo(0.85, 12)
    // Clip space: near (z = -w) stays at NDC -1, far (z = w) lands at NDC 0.7 = window 0.85.
    expect(fpClipZ(-2, 2) / 2).toBeCloseTo(-1, 12)
    expect((fpClipZ(2, 2) / 2 + 1) / 2).toBeCloseTo(0.85, 12)
  })

  it('matches the game reversed-Z rule d\' = 0.85 d + 0.15 under d = 1 - s', () => {
    for (const s of [0, 0.1, 0.5, 0.9, 1]) expect(1 - fpWindowDepth(s)).toBeCloseTo(0.85 * (1 - s) + 0.15, 12)
  })

  it('is monotonic', () => {
    let last = -Infinity
    for (let i = 0; i <= 100; i++) {
      const w = 1 + i * 0.37
      const ndc = fpClipZ(-w + (2 * w * i) / 100, w) / w
      expect(ndc).toBeGreaterThan(last)
      last = ndc
    }
  })

  it('squishes only materials inside a marked subtree, once', () => {
    const fpMaterial = new THREE.MeshStandardMaterial()
    const worldMaterial = new THREE.MeshStandardMaterial()
    const holder = new THREE.Group()
    holder.userData[FP_SQUISH_MARK] = true
    const rig = new THREE.Group()
    holder.add(rig)
    rig.add(new THREE.Mesh(new THREE.BufferGeometry(), fpMaterial))
    const scene = new THREE.Scene()
    scene.add(holder, new THREE.Mesh(new THREE.BufferGeometry(), worldMaterial))
    expect(squishFirstPersonIn(scene)).toBe(1)
    expect(fpMaterial.defines).toHaveProperty(FP_SQUISH_DEFINE)
    expect(fpMaterial.defines).toHaveProperty('STANDARD')
    expect(worldMaterial.defines).not.toHaveProperty(FP_SQUISH_DEFINE)
    // A compile door on the rig alone sees the holder's mark through its ancestors.
    expect(squishFirstPersonIn(rig)).toBe(0)
    const late = new THREE.MeshBasicMaterial()
    rig.add(new THREE.Mesh(new THREE.BufferGeometry(), late))
    expect(squishFirstPersonIn(rig)).toBe(1)
  })

  it('adds the statement to a custom shader without project_vertex, and to the chunk once', () => {
    const src = 'void main() {\n  gl_Position = vec4(0.0);\n}\n'
    const out = squishVertexSource(src)
    expect(out.indexOf(FP_SQUISH_DEFINE)).toBeGreaterThan(out.indexOf('gl_Position = vec4'))
    expect(squishVertexSource(out)).toBe(out)
    installFirstPersonSquish()
    installFirstPersonSquish()
    const chunk = (THREE.ShaderChunk as unknown as Record<string, string>).project_vertex
    expect(chunk.split(FP_SQUISH_DEFINE).length).toBe(2)
  })
})
