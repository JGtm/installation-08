// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { buildBodyShadow, shadowDepthOfKind, shareShadowDepth } from './bodyShadow3d'
import { disposeVariants, drawKindOf, eachVariant, kindVariant } from './kindVariant3d'
import { shadowVariants } from './shadowDepth3d'

function skinned(material: THREE.Material = new THREE.MeshStandardMaterial()): THREE.SkinnedMesh {
  const g = new THREE.BoxGeometry()
  const n = g.getAttribute('position').count
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4))
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(0.25), 4))
  const mesh = new THREE.SkinnedMesh(g, material)
  return mesh
}

function instanced(color: boolean): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 2)
  if (color) mesh.setColorAt(0, new THREE.Color(1, 0, 0))
  return mesh
}

function morphed(): THREE.Mesh {
  const g = new THREE.BoxGeometry()
  g.morphAttributes.position = [g.getAttribute('position').clone()]
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial())
}

describe('drawKindOf', () => {
  it('tells apart every object input three checks between draws', () => {
    const kinds = [new THREE.Mesh(new THREE.BoxGeometry()), skinned(), instanced(false), instanced(true), morphed()].map(drawKindOf)
    expect(kinds).toEqual(['mesh', 'skinned', 'instanced', 'instanced+color', 'mesh|morphp1'])
  })
})

describe('kindVariant (the outline mask material)', () => {
  it('gives each kind its own instance, sharing the uniforms object and compile hooks', () => {
    const base = new THREE.ShaderMaterial({ uniforms: { uSide: { value: new THREE.Vector3() } }, defines: { A: 1 }, side: THREE.DoubleSide })
    base.onBeforeCompile = () => {}
    const plain = new THREE.Mesh(new THREE.BoxGeometry())
    const skin = skinned()
    const stand = instanced(false)
    const a = kindVariant(base, skin)
    const b = kindVariant(base, plain)
    const c = kindVariant(base, stand)
    expect(a).toBe(base)
    expect(new Set([a, b, c]).size).toBe(3)
    expect(kindVariant(base, skinned())).toBe(a)
    expect(kindVariant(base, new THREE.Mesh(new THREE.BoxGeometry()))).toBe(b)
    for (const m of [b, c]) {
      expect(m.uniforms).toBe(base.uniforms)
      expect(m.defines).toEqual(base.defines)
      expect(m.side).toBe(base.side)
      expect(m.vertexShader).toBe(base.vertexShader)
      expect(m.fragmentShader).toBe(base.fragmentShader)
      expect(m.onBeforeCompile).toBe(base.onBeforeCompile)
      expect(m.customProgramCacheKey()).toBe(base.customProgramCacheKey())
    }
    // A value set on the base reaches every instance.
    base.uniforms.uSide.value.set(1, 0, 0)
    expect((c.uniforms.uSide.value as THREE.Vector3).x).toBe(1)
    const seen: THREE.Material[] = []
    eachVariant(base, (m) => seen.push(m))
    expect(seen).toEqual([a, b, c])
    disposeVariants(base)
    expect(kindVariant(base, plain)).toBe(base)
  })
})

describe('shareShadowDepth (the shadow pass depth material)', () => {
  it('gives each non-plain kind its own shared depth material and leaves plain meshes on three\'s', () => {
    const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    const s1 = skinned()
    const s2 = skinned()
    const i1 = instanced(false)
    const i2 = instanced(true)
    const mo = morphed()
    for (const m of [plain, s1, s2, i1, i2, mo]) {
      m.castShadow = true
      shareShadowDepth(m)
    }
    expect(plain.customDepthMaterial).toBeUndefined()
    expect(s1.customDepthMaterial).toBe(s2.customDepthMaterial)
    expect(s1.customDepthMaterial).toBe(shadowDepthOfKind('skinned'))
    const depths = [s1, i1, i2, mo].map((m) => m.customDepthMaterial)
    expect(new Set(depths).size).toBe(4)
    for (const d of depths) expect((d as THREE.MeshDepthMaterial).depthPacking).toBe(THREE.RGBADepthPacking)
  })

  it('leaves a cutout caster to three\'s per-material clone', () => {
    const cut = skinned(new THREE.MeshStandardMaterial({ alphaTest: 0.5 }))
    cut.castShadow = true
    shareShadowDepth(cut)
    expect(cut.customDepthMaterial).toBeUndefined()
  })

  it('is applied by the shadow census, and a skinned piece holding it still merges', () => {
    const root = new THREE.Group()
    const bone = new THREE.Bone()
    root.add(bone)
    const skeleton = new THREE.Skeleton([bone])
    const pieces = [skinned(), skinned()]
    for (const p of pieces) {
      p.castShadow = true
      p.bind(skeleton)
      root.add(p)
    }
    shadowVariants(root)
    for (const p of pieces) expect(p.customDepthMaterial).toBe(shadowDepthOfKind('skinned'))
    const merged = buildBodyShadow(root)
    expect(merged.merged).toBe(2)
    merged.dispose()
  })
})
