// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * zoneMeter3d — THE ZONE'S CAPTURE RING: the zone waypoint template's radial meters (`nvpt`
 * d8bbeda5: 727fd251 on `bitm` 4d835c56, the diamond's; 47e1f701 on `bitm` 89092604, the
 * circle's), exported as `ObjectiveZoneMeter-*.png` (`weaponicons/objective_navpoint.go`).
 *
 * The bitmap carries the sweep in its color: red stays full and blue rises clockwise from 12
 * o'clock (red there, magenta just left of it; `libtool bitmap 89092604 -png -sheet`). A pixel
 * is drawn while its blue is at or under the fill, in its own alpha. INFERRED: that the meter's
 * shader reads the blue channel this way (the sheet's ramp; the shader is not read here).
 *
 * The ring is a mask: `meterMask` writes it into a canvas once per fill step, and the drawn
 * element shows its ink through it, so the ink stays the page's CSS team color.
 */

/** The fill steps a mask is redrawn at (the bitmap is 96 px across: finer steps change nothing). */
export const METER_STEPS = 96

/** meterStep: the fill (0..1) as a whole step, 0 at rest. */
export function meterStep(progress: number | null): number {
  if (progress === null || !(progress > 0)) return 0
  return Math.min(METER_STEPS, Math.max(1, Math.round(progress * METER_STEPS)))
}

/**
 * meterMaskPixels: the mask's RGBA for a fill step: white where the source's blue (the sweep) is
 * at or under the fill, in the source's alpha; clear elsewhere.
 */
export function meterMaskPixels(src: Uint8ClampedArray, step: number, out: Uint8ClampedArray): void {
  const cut = (step / METER_STEPS) * 255
  for (let i = 0; i + 3 < src.length; i += 4) {
    const on = step > 0 && src[i + 3] > 0 && src[i + 2] <= cut
    out[i] = 255
    out[i + 1] = 255
    out[i + 2] = 255
    out[i + 3] = on ? src[i + 3] : 0
  }
}

/** readMeterSource: a decoded meter image's pixels (made at load). Null when the page cannot read it. */
export function readMeterSource(img: HTMLImageElement): ImageData | null {
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (w === 0 || h === 0) return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  g.drawImage(img, 0, 0)
  try {
    return g.getImageData(0, 0, w, h)
  } catch {
    return null
  }
}

/** meterMaskUrl: the mask image of a fill step, as a data URL for a CSS mask. */
export function meterMaskUrl(src: ImageData, step: number): string {
  const c = document.createElement('canvas')
  c.width = src.width
  c.height = src.height
  const g = c.getContext('2d')
  if (!g) return ''
  const out = g.createImageData(src.width, src.height)
  meterMaskPixels(src.data, step, out.data)
  g.putImageData(out, 0, 0)
  return c.toDataURL('image/png')
}
