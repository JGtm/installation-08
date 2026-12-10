// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { EXPORT_COLOR_SPACE, i420ByteLength, rgbaToI420Bt709Limited } from './exportI420'

/** A solid w x h RGBA picture. */
function solid(w: number, h: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) px.set([r, g, b, a], i * 4)
  return px
}

/** The Y, Cb, Cr of the first sample of each plane. */
function firstYuv(out: Uint8Array, w: number, h: number): [number, number, number] {
  return [out[0], out[w * h], out[w * h + (w / 2) * (h / 2)]]
}

describe('rgbaToI420Bt709Limited', () => {
  // Reference code values: BT.709 limited range, 8 bits (the standard color bar values).
  const cases: [string, [number, number, number], [number, number, number]][] = [
    ['black', [0, 0, 0], [16, 128, 128]],
    ['white', [255, 255, 255], [235, 128, 128]],
    ['red', [255, 0, 0], [63, 102, 240]],
    ['green', [0, 255, 0], [173, 42, 26]],
    ['blue', [0, 0, 255], [32, 240, 118]],
    ['mid grey', [128, 128, 128], [126, 128, 128]],
  ]
  for (const [name, rgb, yuv] of cases) {
    it(`maps ${name} to Y/Cb/Cr ${yuv.join('/')}`, () => {
      const out = rgbaToI420Bt709Limited(solid(4, 2, ...rgb), 4, 2)
      expect(out.length).toBe(i420ByteLength(4, 2))
      expect(firstYuv(out, 4, 2)).toEqual(yuv)
      // Every sample of a solid picture is the same.
      expect(new Set(out.subarray(0, 8))).toEqual(new Set([yuv[0]]))
    })
  }

  it('keeps luma inside 16..235 and chroma inside 16..240 for every input', () => {
    const w = 16
    const h = 16
    const px = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < px.length; i++) px[i] = (i * 97) % 256
    const out = rgbaToI420Bt709Limited(px, w, h)
    const luma = out.subarray(0, w * h)
    const chroma = out.subarray(w * h)
    expect(Math.min(...luma)).toBeGreaterThanOrEqual(16)
    expect(Math.max(...luma)).toBeLessThanOrEqual(235)
    expect(Math.min(...chroma)).toBeGreaterThanOrEqual(16)
    expect(Math.max(...chroma)).toBeLessThanOrEqual(240)
  })

  it('places each 2x2 block in its own chroma sample and averages it', () => {
    // Left 2x2 block white, right 2x2 block black.
    const px = solid(4, 2, 0, 0, 0)
    for (const i of [0, 1, 4, 5]) px.set([255, 255, 255, 255], i * 4)
    const out = rgbaToI420Bt709Limited(px, 4, 2)
    expect(Array.from(out.subarray(0, 8))).toEqual([235, 235, 16, 16, 235, 235, 16, 16])
    expect(Array.from(out.subarray(8))).toEqual([128, 128, 128, 128])
    // A block of red and blue halves averages its chroma.
    const mixed = solid(2, 2, 255, 0, 0)
    mixed.set([0, 0, 255, 255], 4)
    mixed.set([0, 0, 255, 255], 12)
    const m = rgbaToI420Bt709Limited(mixed, 2, 2)
    expect(m[4]).toBe(171) // Cb of (127.5, 0, 127.5)
    expect(m[5]).toBe(179) // Cr of (127.5, 0, 127.5)
  })

  it('composites transparent pixels over black', () => {
    expect(firstYuv(rgbaToI420Bt709Limited(solid(2, 2, 255, 255, 255, 0), 2, 2), 2, 2)).toEqual([16, 128, 128])
  })

  it('reuses the buffer it is given', () => {
    const out = new Uint8Array(i420ByteLength(2, 2))
    expect(rgbaToI420Bt709Limited(solid(2, 2, 0, 0, 0), 2, 2, out)).toBe(out)
  })

  it('rejects odd or empty sizes and short buffers', () => {
    expect(() => rgbaToI420Bt709Limited(solid(3, 2, 0, 0, 0), 3, 2)).toThrow(RangeError)
    expect(() => rgbaToI420Bt709Limited(solid(2, 3, 0, 0, 0), 2, 3)).toThrow(RangeError)
    expect(() => rgbaToI420Bt709Limited(new Uint8ClampedArray(0), 0, 0)).toThrow(RangeError)
    expect(() => rgbaToI420Bt709Limited(solid(2, 2, 0, 0, 0), 4, 2)).toThrow(RangeError)
    expect(() => rgbaToI420Bt709Limited(solid(2, 2, 0, 0, 0), 2, 2, new Uint8Array(4))).toThrow(RangeError)
  })

  it('declares limited-range BT.709', () => {
    expect(EXPORT_COLOR_SPACE).toEqual({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false })
  })
})
