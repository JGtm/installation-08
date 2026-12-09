// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * paintTable3d.ts — THE PAINT OF MANY PIECES IN ONE TEXTURE, read by a merged draw
 * (`armorMerged3d`): one row per piece, `TABLE_TEXELS` RGBA float texels wide, read with
 * `texelFetch` at the row a vertex carries.
 *
 * A row holds what a painted piece's material holds in its uniforms (`armorMaterial3d`), the same
 * floats: the `PAINT_SLOTS` x `VEC4_PER_SLOT` vectors of `packPaint` (texels 0 to 47), `uArmorHas`
 * (48), `uPaintGlobal` (49), `uPaintOffset` and the normal scale three would upload for the piece's
 * material (50: offset x, y, scale x, y), and the layer of each of its maps in its array (51: ASG,
 * mask 0, mask 1, normal; -1 without one).
 */
import * as THREE from 'three'

import { PAINT_SLOTS, VEC4_PER_SLOT } from './armorMaterial3d'

/** The paint vectors (`packPaint`), texels 0 to PAINT_TEXELS - 1. */
export const PAINT_TEXELS = PAINT_SLOTS * VEC4_PER_SLOT
export const HAS_TEXEL = PAINT_TEXELS
export const GLOBAL_TEXEL = PAINT_TEXELS + 1
export const OFFSET_TEXEL = PAINT_TEXELS + 2
export const LAYER_TEXEL = PAINT_TEXELS + 3
/** A row's width in texels. */
export const TABLE_TEXELS = PAINT_TEXELS + 4

type Vec2 = { x: number; y: number }
type Vec4 = { x: number; y: number; z: number; w: number }

/** What a row holds, read from a piece's material. */
export interface TableRow {
  /** `packPaint`'s data (PAINT_TEXELS x 4 floats). */
  paint: ArrayLike<number>
  has: Vec4
  globals: Vec4
  offset: Vec2
  normalScale: Vec2
  /** The layers of ASG, mask 0, mask 1 and normal (-1: none). */
  layers: readonly [number, number, number, number]
}

/** packTableRow writes `r` into row `row` of `out` (a table's data). */
export function packTableRow(out: Float32Array, row: number, r: TableRow): void {
  if (r.paint.length !== PAINT_TEXELS * 4) throw new Error(`paint table: ${r.paint.length} paint floats`)
  const o = row * TABLE_TEXELS * 4
  for (let i = 0; i < PAINT_TEXELS * 4; i++) out[o + i] = r.paint[i]
  const h = o + HAS_TEXEL * 4
  out[h] = r.has.x
  out[h + 1] = r.has.y
  out[h + 2] = r.has.z
  out[h + 3] = r.has.w
  const g = o + GLOBAL_TEXEL * 4
  out[g] = r.globals.x
  out[g + 1] = r.globals.y
  out[g + 2] = r.globals.z
  out[g + 3] = r.globals.w
  const f = o + OFFSET_TEXEL * 4
  out[f] = r.offset.x
  out[f + 1] = r.offset.y
  out[f + 2] = r.normalScale.x
  out[f + 3] = r.normalScale.y
  const l = o + LAYER_TEXEL * 4
  for (let i = 0; i < 4; i++) out[l + i] = r.layers[i]
}

/** A table of `rows` rows, its texture uploaded by three on its first draw. */
export class PaintTable {
  readonly rows: number
  readonly data: Float32Array<ArrayBuffer>
  readonly texture: THREE.DataTexture

  constructor(rows: number) {
    this.rows = Math.max(1, rows)
    this.data = new Float32Array(TABLE_TEXELS * this.rows * 4)
    const t = new THREE.DataTexture(this.data, TABLE_TEXELS, this.rows, THREE.RGBAFormat, THREE.FloatType)
    t.magFilter = THREE.NearestFilter
    t.minFilter = THREE.NearestFilter
    t.generateMipmaps = false
    t.colorSpace = THREE.NoColorSpace
    t.needsUpdate = true
    this.texture = t
  }

  set(row: number, r: TableRow): void {
    packTableRow(this.data, row, r)
    this.texture.needsUpdate = true
  }

  dispose(): void {
    this.texture.dispose()
  }
}
