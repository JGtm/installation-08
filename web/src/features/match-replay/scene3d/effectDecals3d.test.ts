// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { EffectDecals, decalAlpha, decalPoolKey, decalSeconds, decalSide, decalUnit, type DecalEntry, type ShotDecal } from './effectDecals3d'
import type { EffectFiles } from './particleDraw3d'

// The Frag's scorch (decs 49b21946): fade time 25 s, radius 0.6 to 0.8.
const ENTRY: DecalEntry = { albedo: { file: 'fx-d0f6b117.png', layers: 1, srgb: true }, blend: 23, radius: [0.6, 0.8], clampAngle: 0, cullAngle: 110, depthBias: 0.002, aspect: 1 }
const SCORCH: ShotDecal = { start: 0.1, fadeTime: 25, randomRotation: true, decals: [ENTRY] }

describe('effectDecals3d: a stamp\'s timing and size', () => {
  it('shows from its event and fades linearly over its fade time', () => {
    expect(decalAlpha(SCORCH, 0.05)).toBe(0)
    expect(decalAlpha(SCORCH, 0.1)).toBeCloseTo(1)
    expect(decalAlpha(SCORCH, 12.6)).toBeCloseTo(0.5)
    expect(decalAlpha(SCORCH, 25.1)).toBe(0)
    expect(decalAlpha({ ...SCORCH, fadeTime: 0 }, 1)).toBe(0)
    expect(decalSeconds(SCORCH)).toBeCloseTo(25.1)
  })

  it('is twice its radius across, picked between its bounds', () => {
    expect(decalSide(ENTRY, 0)).toBeCloseTo(1.2)
    expect(decalSide(ENTRY, 1)).toBeCloseTo(1.6)
  })

  it('draws the same seeded value every frame, in [0, 1)', () => {
    const u = decalUnit(7, 3)
    expect(decalUnit(7, 3)).toBe(u)
    expect(u).toBeGreaterThanOrEqual(0)
    expect(u).toBeLessThan(1)
    expect(decalUnit(8, 3)).not.toBe(u)
  })
})

describe('effectDecals3d: the material tint', () => {
  // The Plasma's ground scorch (decs d29b120e, shader 9986ae8d): the same picture as the Frag's,
  // with albedo_tint (0.007, 0.007, 0.021) and alpha_multiplier 1.
  const TINTED: DecalEntry = { ...ENTRY, tint: [0.00699541, 0.00699541, 0.02121901], alphaMultiplier: 1 }
  const files = { texture: () => new THREE.Texture() } as unknown as EffectFiles

  it('keys the pools by picture and tint, so the Frag and Plasma scorches draw apart', () => {
    expect(decalPoolKey(ENTRY)).toBe('fx-d0f6b117.png')
    expect(decalPoolKey(TINTED)).not.toBe(decalPoolKey(ENTRY))
    const root = new THREE.Group()
    const decals = new EffectDecals(root, 'test')
    decals.prepare(ENTRY, files)
    decals.prepare(TINTED, files)
    decals.prepare(TINTED, files)
    expect(root.children).toHaveLength(2)
    const [plain, tinted] = root.children.map((c) => (c as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms)
    expect(plain.uTint.value.toArray()).toEqual([1, 1, 1])
    expect(tinted.uTint.value.toArray().map((v: number) => Math.fround(v))).toEqual(TINTED.tint!.map((v) => Math.fround(v)))
    expect(tinted.uAlpha.value).toBe(1)
    decals.dispose()
  })
})
