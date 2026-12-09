// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import type { ShieldLightQuad } from '../model/shieldScreen'
import { encodeLightRgb, levelsFromPixels, rasterizeLight, rasterizeQuads, type RasterScratch } from './shieldLightPaint'

// Synthetic bitmaps and quads (nothing of the game): the lent-buffer path and the clear-pixel
// shortcut must give exactly what the plain path gives.

function rng(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

function bitmap(key: object, w: number, h: number, seed: number) {
  const r = rng(seed)
  const d = new Uint8Array(w * h * 4)
  // A third of the texels clear, so regions of no light exist.
  for (let i = 0; i < w * h; i++) {
    const on = r() > 0.33
    for (let c = 0; c < 4; c++) d[i * 4 + c] = on ? Math.floor(r() * 256) : 0
  }
  levelsFromPixels(key, w, h, d)
  return key as unknown as CanvasImageSource & { width: number; height: number }
}

const keyA = { width: 16, height: 8 }
const keyB = { width: 8, height: 8 }
const images = (b: string) => (b === 'a' ? bitmap(keyA, 16, 8, 7) : b === 'b' ? bitmap(keyB, 8, 8, 11) : null)

const quad = (over: Partial<ShieldLightQuad>): ShieldLightQuad => ({
  bitmap: 'a', m: [1, 0, 0, 1, 10, 5], w: 60, h: 20, flipX: false, flipY: false, tint: [0.9, 0.7, 1.2], opacity: 0.8, ...over,
})

const quads: ShieldLightQuad[] = [
  quad({}),
  quad({ bitmap: 'b', m: [0.8, 0.3, -0.3, 0.8, 40, 10], w: 30, h: 30, additive: false, opacity: 0.6, flipX: true }),
  quad({ bitmap: 'a', m: [1, 0, 0, 1, 0, 0], w: 100, h: 40, tile: [2.5, 1.5], tint: [0.2, 0.4, 0.6] }),
  quad({ bitmap: 'b', w: 50, h: 25, clip: [quad({ bitmap: 'a', w: 30, h: 25 })] }),
]
const at = { x: -5, y: -5, w: 120, h: 60 }

describe('shield light raster with lent buffers', () => {
  it('gives the same rgb and coverage as fresh buffers, call after call, at any size', () => {
    const scratch: RasterScratch = { rgb: new Float32Array(0), cover: new Float32Array(0) }
    for (const k of [0.5, 0.25, 0.5, 0.37]) {
      const plain = rasterizeQuads(quads, images, at, k)
      const lent = rasterizeQuads(quads, images, at, k, scratch)
      expect(lent.w).toBe(plain.w)
      expect(lent.h).toBe(plain.h)
      expect(Array.from(lent.rgb)).toEqual(Array.from(plain.rgb))
      expect(Array.from(lent.alpha)).toEqual(Array.from(plain.alpha))
      expect(Array.from(rasterizeLight(quads, images, at, k, scratch).light)).toEqual(Array.from(rasterizeLight(quads, images, at, k).light))
    }
  })
})

describe('encodeLightRgb clear-pixel shortcut', () => {
  // The encode before the shortcut, kept here as the reference.
  const srgb = (v: number) => { const c = v > 1 ? 1 : v < 0 ? 0 : v; return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055 }
  function reference(light: Float32Array, out: Uint8ClampedArray): boolean {
    let any = false
    for (let i = 0, o = 0; o < out.length; i += 3, o += 4) {
      const r = srgb(light[i]), g = srgb(light[i + 1]), b = srgb(light[i + 2])
      const m = Math.max(r, g, b)
      if (m <= 0) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; continue }
      any = true
      out[o] = (255 * r) / m; out[o + 1] = (255 * g) / m; out[o + 2] = (255 * b) / m; out[o + 3] = 255 * m
    }
    return any
  }

  it('writes the same bytes and answer, zeros, negatives and NaN included', () => {
    const r = rng(3)
    const n = 4000
    const light = new Float32Array(n * 3)
    for (let i = 0; i < light.length; i++) {
      const p = r()
      light[i] = p < 0.4 ? 0 : p < 0.5 ? -r() : p < 0.52 ? Number.NaN : p < 0.6 ? 1 + r() : r() * 0.01
    }
    const a = new Uint8ClampedArray(n * 4).fill(77), b = new Uint8ClampedArray(n * 4).fill(77)
    expect(encodeLightRgb(light, a)).toBe(reference(light, b))
    expect(Array.from(a)).toEqual(Array.from(b))
    const dark = new Float32Array(30)
    expect(encodeLightRgb(dark, new Uint8ClampedArray(40))).toBe(false)
  })
})
