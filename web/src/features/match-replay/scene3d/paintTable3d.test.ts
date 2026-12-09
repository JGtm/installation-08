// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { neutralPaint, type CoatingSwatch } from './armorCoating3d'
import { PAINT_SLOTS, VEC4_PER_SLOT, packPaint } from './armorMaterial3d'
import { GLOBAL_TEXEL, HAS_TEXEL, LAYER_TEXEL, OFFSET_TEXEL, PAINT_TEXELS, PaintTable, TABLE_TEXELS } from './paintTable3d'

const swatch: CoatingSwatch = {
  index: 0, gradient: 'g', gradient_scale: [2, 3], roughness: 2, roughness_white: 0.3, roughness_black: 0.6, metallic: 0.4, emissive: 0.5,
  top: [0.9, 0.8, 0.7], mid: [0.5, 0.4, 0.3], bot: [0.1, 0.2, 0.3], scratch_color: [0.25, 0.25, 0.25], scratch_roughness: 0.15, scratch_metallic: 1,
}

/** texel: row `row`'s texel `i` of `table`, as texelFetch reads it. */
function texel(table: PaintTable, row: number, i: number): number[] {
  const o = (row * TABLE_TEXELS + i) * 4
  return Array.from(table.data.slice(o, o + 4))
}

describe('PaintTable', () => {
  it('a row holds the uniforms of a painted material, texel for vector, in packPaint\'s layout', () => {
    expect(PAINT_TEXELS).toBe(PAINT_SLOTS * VEC4_PER_SLOT)
    expect([HAS_TEXEL, GLOBAL_TEXEL, OFFSET_TEXEL, LAYER_TEXEL, TABLE_TEXELS]).toEqual([48, 49, 50, 51, 52])
    const packed = packPaint({ ...neutralPaint(), zones: [swatch, null, swatch, null, null, null, null], grime: swatch, grimeAmount: 0.5, scratchAmount: 0.25, density: [2, 4], offset: [0.1, 0.2] }, () => 3, () => {})
    const table = new PaintTable(3)
    table.set(1, {
      paint: packed.data,
      has: new THREE.Vector4(1, 0, 1, 0),
      globals: new THREE.Vector4(...packed.globals),
      offset: new THREE.Vector2(...packed.offset),
      normalScale: new THREE.Vector2(0.5, -0.5),
      layers: [2, -1, 7, 4],
    })
    for (let i = 0; i < PAINT_TEXELS; i++) expect(texel(table, 1, i)).toEqual(Array.from(packed.data.slice(i * 4, i * 4 + 4)))
    expect(texel(table, 1, HAS_TEXEL)).toEqual([1, 0, 1, 0])
    expect(texel(table, 1, GLOBAL_TEXEL)).toEqual(Array.from(new Float32Array(packed.globals)))
    expect(texel(table, 1, OFFSET_TEXEL)).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.5, -0.5])))
    expect(texel(table, 1, LAYER_TEXEL)).toEqual([2, -1, 7, 4])
    // The other rows are untouched.
    expect(texel(table, 0, 0)).toEqual([0, 0, 0, 0])
    expect(texel(table, 2, LAYER_TEXEL)).toEqual([0, 0, 0, 0])
  })

  it('is a float texture read texel by texel: no filtering, no levels', () => {
    const table = new PaintTable(2)
    const t = table.texture
    expect([t.image.width, t.image.height]).toEqual([TABLE_TEXELS, 2])
    expect([t.type, t.format, t.magFilter, t.minFilter, t.generateMipmaps]).toEqual([THREE.FloatType, THREE.RGBAFormat, THREE.NearestFilter, THREE.NearestFilter, false])
  })

  it('refuses a paint of the wrong length', () => {
    const table = new PaintTable(1)
    expect(() => table.set(0, { paint: new Float32Array(4), has: new THREE.Vector4(), globals: new THREE.Vector4(), offset: new THREE.Vector2(), normalScale: new THREE.Vector2(), layers: [0, 0, 0, 0] })).toThrow()
  })
})
