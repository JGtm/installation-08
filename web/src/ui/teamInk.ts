// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * teamInk — the text color on a plate filled with a team's color. White stays while it holds at
 * least 3:1 contrast with the fill (WCAG AA for large text, which the plates' bold display type
 * is); past that (a light team color such as yellow) the text turns dark.
 */

/** The dark ink, the timeline's own near-black. */
export const DARK_INK = '#0d0a12'
export const LIGHT_INK = '#fff'
/** WCAG AA contrast for large text. */
const MIN_WHITE_CONTRAST = 3

/** `#rgb`, `#rrggbb` or `rgb(r, g, b)` as 0..255 channels; null for anything else. */
export function parseColor(color: string): [number, number, number] | null {
  const c = color.trim()
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c)
  if (m) return [m[1], m[2], m[3]].map((h) => parseInt(h + h, 16)) as [number, number, number]
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i.exec(c)
  if (m) return [m[1], m[2], m[3]].map((h) => parseInt(h, 16)) as [number, number, number]
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c)
  if (m) return [m[1], m[2], m[3]].map(Number) as [number, number, number]
  return null
}

/** WCAG relative luminance of an sRGB color. */
export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** The ink for text on `fill`: white unless white falls under 3:1 against it. */
export function inkOn(fill: string): string {
  const rgb = parseColor(fill)
  if (!rgb) return LIGHT_INK
  const whiteContrast = 1.05 / (relativeLuminance(rgb) + 0.05)
  return whiteContrast >= MIN_WHITE_CONTRAST ? LIGHT_INK : DARK_INK
}
