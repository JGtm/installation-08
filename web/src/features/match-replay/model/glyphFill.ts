// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * glyphFill.ts — the body of a grenade or equipment glyph: the inside of its outline.
 *
 * The HUD's grenade and equipment glyphs (`internal/weaponicons/hud.go`, white on alpha) are mostly
 * line art: the frag is an outline and a grid with nothing between. The game's slot shows them with
 * a light body (Jordan's 2026-11-30 capture; he asks for "a background of like 50% transparency"),
 * as the in-hand weapon has its silhouette under its line art. No silhouette bitmap is decoded for
 * these glyphs, so the body is built from the glyph itself: every pixel the outside cannot reach
 * without crossing the glyph's ink (a flood fill from the border). A glyph whose outline is open
 * gets no body there, never a guessed one. INFERRED construction, not a game bitmap.
 */

/** A pixel at or above this alpha (0-255) is ink: the flood from the border stops at it. */
export const GLYPH_WALL_ALPHA = 64

/**
 * interiorMask: 255 for every pixel of a `w` x `h` alpha image (`alpha[i]` 0-255, row-major) that the
 * border cannot reach through pixels below `wall`, 0 elsewhere. The ink itself counts as inside, so
 * the mask is the glyph's whole silhouette.
 */
export function interiorMask(alpha: ArrayLike<number>, w: number, h: number, wall = GLYPH_WALL_ALPHA): Uint8Array {
  const out = new Uint8Array(w * h).fill(255)
  const stack: number[] = []
  const visit = (i: number) => {
    if (out[i] === 0 || alpha[i] >= wall) return
    out[i] = 0
    stack.push(i)
  }
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1) }
  while (stack.length) {
    const i = stack.pop() as number
    const x = i % w, y = (i - x) / w
    if (x > 0) visit(i - 1)
    if (x < w - 1) visit(i + 1)
    if (y > 0) visit(i - w)
    if (y < h - 1) visit(i + w)
  }
  return out
}

const cache = new Map<string, Promise<string | null>>()

/**
 * glyphFillUrl: a data URL of the glyph at `url`'s body (white, opaque inside, clear outside), the
 * same size as the glyph so it lines up under it. Built once per URL; null where the image does not
 * load or a canvas cannot be read (a headless test), and the slot then draws the glyph alone.
 */
export function glyphFillUrl(url: string): Promise<string | null> {
  let found = cache.get(url)
  if (!found) {
    found = new Promise<string | null>((resolve) => {
      const img = new Image()
      img.onload = () => {
        try {
          const w = img.naturalWidth, h = img.naturalHeight
          if (!w || !h) return resolve(null)
          const canvas = document.createElement('canvas')
          canvas.width = w; canvas.height = h
          // In memory: read back from the GPU, the first glyph froze the view 8.2 s on a cold launch
          // (the GPU process built the canvas's program first; 05dfe4e9 on nit34, 2026-12-01).
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (!ctx) return resolve(null)
          ctx.drawImage(img, 0, 0)
          const data = ctx.getImageData(0, 0, w, h)
          const alpha = new Uint8Array(w * h)
          for (let i = 0; i < w * h; i++) alpha[i] = data.data[i * 4 + 3]
          const mask = interiorMask(alpha, w, h)
          for (let i = 0; i < w * h; i++) {
            data.data[i * 4] = 255; data.data[i * 4 + 1] = 255; data.data[i * 4 + 2] = 255; data.data[i * 4 + 3] = mask[i]
          }
          ctx.putImageData(data, 0, 0)
          resolve(canvas.toDataURL('image/png'))
        } catch {
          resolve(null)
        }
      }
      img.onerror = () => resolve(null)
      img.src = url
    })
    cache.set(url, found)
  }
  return found
}
