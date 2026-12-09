// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * exportI420.ts — THE EXPORT'S COLOR CONVERSION: RGBA canvas pixels to I420, limited-range BT.709.
 *
 * WHY WE CONVERT OURSELVES. A `VideoFrame` built from a canvas is RGB, and the browser picks the
 * YUV conversion inside its encoder path. That choice changed under us: exports from 2026-11-30
 * were `yuv420p tv smpte170m`, later ones `yuvj420p pc bt709` with luma over 0..255. Most players
 * and sites ignore the full-range flag and read limited, so blacks crushed and whites clipped.
 * Handing the encoder I420 that is ALREADY limited-range BT.709, with an explicit `colorSpace`,
 * leaves it nothing to choose: the range is ours, whatever encoder the browser picks.
 *
 * The canvas values are sRGB-ENCODED and are converted as is (no linearization): Y'CbCr is
 * defined on gamma-encoded R'G'B', and this is what every video tool does with sRGB sources.
 *
 * Chroma is 4:2:0: each Cb/Cr sample is the 2x2 block's average (the conversion is linear in
 * R'G'B', so averaging the RGB first is exact). Transparent pixels are composited over black,
 * the export's backdrop, so a partial alpha never depends on the browser.
 */

/** The `colorSpace` of every exported frame and of the file's `colr` box. */
export const EXPORT_COLOR_SPACE: VideoColorSpaceInit = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
}

/** BT.709 luma weights (Rec. ITU-R BT.709-6, item 3.2). */
const KR = 0.2126
const KB = 0.0722
const KG = 1 - KR - KB

/** Limited-range scales: luma spans 219 codes from 16, chroma 224 codes around 128. */
const Y_SCALE = 219 / 255
const C_SCALE = 224 / 255

// Y = 16 + Y_SCALE * (KR R + KG G + KB B), on 0..255 inputs.
const YR = KR * Y_SCALE
const YG = KG * Y_SCALE
const YB = KB * Y_SCALE
// Cb = 128 + C_SCALE * (B - Y) / (2 (1 - KB)); Cr = 128 + C_SCALE * (R - Y) / (2 (1 - KR)).
const CB_DIV = 2 * (1 - KB)
const CR_DIV = 2 * (1 - KR)
const UR = (-KR / CB_DIV) * C_SCALE
const UG = (-KG / CB_DIV) * C_SCALE
const UB = 0.5 * C_SCALE
const VR = 0.5 * C_SCALE
const VG = (-KG / CR_DIV) * C_SCALE
const VB = (-KB / CR_DIV) * C_SCALE

/** The byte size of an I420 picture of this (even) size: a full Y plane and two quarter planes. */
export function i420ByteLength(width: number, height: number): number {
  return width * height + 2 * (width / 2) * (height / 2)
}

/**
 * rgbaToI420Bt709Limited converts `width x height` RGBA pixels (tightly packed, as `getImageData`
 * returns them) into one I420 buffer: the Y plane, then Cb, then Cr, each tightly packed. PURE.
 *
 * Both dimensions must be even and at least 2: the export's sizes always are (`evenSize`), and a
 * 4:2:0 picture with an odd side has no clean representation. `out` is reused when given (the
 * export calls this once per frame); it must hold `i420ByteLength(width, height)` bytes.
 *
 * Cost per frame: one pass over every pixel (about 12 multiply-adds for Y, alpha included) plus
 * one pass per 2x2 block (about 12 for Cb/Cr): roughly 15 ops per pixel.
 */
export function rgbaToI420Bt709Limited(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  out?: Uint8Array,
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width % 2 || height % 2) {
    throw new RangeError(`I420 needs even dimensions of at least 2, got ${width}x${height}`)
  }
  if (rgba.length < width * height * 4) {
    throw new RangeError(`RGBA buffer holds ${rgba.length} bytes, ${width}x${height} needs ${width * height * 4}`)
  }
  const size = i420ByteLength(width, height)
  const dst = out ?? new Uint8Array(size)
  if (dst.length < size) throw new RangeError(`I420 buffer holds ${dst.length} bytes, needs ${size}`)
  const lumaSize = width * height
  const cw = width / 2
  const cbBase = lumaSize
  const crBase = lumaSize + cw * (height / 2)
  const stride = width * 4

  for (let y = 0; y < height; y += 2) {
    const row0 = y * stride
    const row1 = row0 + stride
    const yRow0 = y * width
    const yRow1 = yRow0 + width
    const cRow = (y / 2) * cw
    for (let x = 0; x < width; x += 2) {
      const i00 = row0 + x * 4
      const i01 = i00 + 4
      const i10 = row1 + x * 4
      const i11 = i10 + 4
      let r0 = rgba[i00], g0 = rgba[i00 + 1], b0 = rgba[i00 + 2]
      let r1 = rgba[i01], g1 = rgba[i01 + 1], b1 = rgba[i01 + 2]
      let r2 = rgba[i10], g2 = rgba[i10 + 1], b2 = rgba[i10 + 2]
      let r3 = rgba[i11], g3 = rgba[i11 + 1], b3 = rgba[i11 + 2]
      // Over black: an opaque pixel (the norm) is untouched.
      const a0 = rgba[i00 + 3], a1 = rgba[i01 + 3], a2 = rgba[i10 + 3], a3 = rgba[i11 + 3]
      if (a0 !== 255) { const k = a0 / 255; r0 *= k; g0 *= k; b0 *= k }
      if (a1 !== 255) { const k = a1 / 255; r1 *= k; g1 *= k; b1 *= k }
      if (a2 !== 255) { const k = a2 / 255; r2 *= k; g2 *= k; b2 *= k }
      if (a3 !== 255) { const k = a3 / 255; r3 *= k; g3 *= k; b3 *= k }
      // All terms are within [16, 235] by construction: `+ 0.5 | 0` rounds without a clamp.
      dst[yRow0 + x] = (16.5 + YR * r0 + YG * g0 + YB * b0) | 0
      dst[yRow0 + x + 1] = (16.5 + YR * r1 + YG * g1 + YB * b1) | 0
      dst[yRow1 + x] = (16.5 + YR * r2 + YG * g2 + YB * b2) | 0
      dst[yRow1 + x + 1] = (16.5 + YR * r3 + YG * g3 + YB * b3) | 0
      const r = (r0 + r1 + r2 + r3) * 0.25
      const g = (g0 + g1 + g2 + g3) * 0.25
      const b = (b0 + b1 + b2 + b3) * 0.25
      const c = cRow + x / 2
      dst[cbBase + c] = (128.5 + UR * r + UG * g + UB * b) | 0
      dst[crBase + c] = (128.5 + VR * r + VG * g + VB * b) | 0
    }
  }
  return dst
}
