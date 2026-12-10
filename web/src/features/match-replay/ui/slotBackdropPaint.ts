// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * slotBackdropPaint.ts — the weapon corner's slot backdrop (`slotBackdrop.ts`, from the grenade slot
 * screen af8a25b4) painted for the two places that composite it as the game does, in linear light:
 * the live HUD hands a covering canvas and a light canvas to the 3D view's HUD pass (`hudLight3d`,
 * slot 'corner'), and the video export lays it on its frame's own pixels (`compositeSlotBackdrop`).
 * Until the HUD set serves the screen and its bitmaps, nothing is drawn.
 */
import { hudScreenPart, type SpecPart } from '../model/reticleScreens'
import { SLOT_BOX, SLOT_EMPTY_STATE, SLOT_SCREEN, slotBackdropAt, slotBackdropLayers, type BitmapPixels, type SlotLayer, type SlotSample } from '../model/slotBackdrop'
import { reticleImage } from './reticleImages'

/**
 * A slot's box, in device pixels of the canvas (or frame) it is painted on. mpty: the slot holds
 * nothing and is drawn in its state 0 (SLOT_EMPTY_STATE), under the other slots.
 */
export interface SlotRect { x: number; y: number; w: number; h: number; empty?: boolean }

const pixelCache = new Map<string, BitmapPixels>()

/** bitmapPixels: a served bitmap's decoded pixels, read once it has loaded; null before. */
export function bitmapPixels(bitmap: string): BitmapPixels | null {
  const hit = pixelCache.get(bitmap)
  if (hit) return hit
  const img = reticleImage(bitmap)
  if (!img || typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0)
  const p = { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data }
  pixelCache.set(bitmap, p)
  return p
}

let layersOf: { part: SpecPart; layers: SlotLayer[] | null; empty: SlotLayer[] | null } | null = null

/** servedSlotLayers: the backdrop's layers from the served slot screen, null until it is served (and its bitmaps loaded). */
export function servedSlotLayers(): SlotLayer[] | null {
  const part = hudScreenPart(SLOT_SCREEN)
  if (!part) return null
  if (layersOf?.part !== part) layersOf = { part, layers: slotBackdropLayers(part), empty: slotBackdropLayers(part, SLOT_EMPTY_STATE) }
  const layers = layersOf.layers
  return layers && layers.every((l) => bitmapPixels(l.bitmap)) ? layers : null
}

/** servedEmptySlotLayers: the same backdrop in the slot's state 0 (SLOT_EMPTY_STATE), null until served. */
export function servedEmptySlotLayers(): SlotLayer[] | null {
  return servedSlotLayers() ? layersOf?.empty ?? null : null
}

/** paintOrder: the slots with the empty ones first, so the others draw over them (state 0's offset_z 20). */
function paintOrder<T extends { empty?: boolean }>(slots: readonly T[]): T[] {
  return [...slots.filter((s) => s.empty), ...slots.filter((s) => !s.empty)]
}

/**
 * deviceRects: `slots` in `ctx`'s current coordinates as device-pixel boxes (its transform's scale
 * and offset; the HUD never rotates or skews). A context without `getTransform` keeps them as given.
 */
export function deviceRects(ctx: CanvasRenderingContext2D, slots: readonly SlotRect[]): SlotRect[] {
  const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null
  if (!m) return [...slots]
  return slots.map((r) => ({ x: m.a * r.x + m.e, y: m.d * r.y + m.f, w: m.a * r.w, h: m.d * r.h, empty: r.empty }))
}

const srgb = (v: number) => { const c = v > 1 ? 1 : v < 0 ? 0 : v; return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055 }
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

/** forEachSlotPixel: every device pixel of each slot's box, with the backdrop there. */
function forEachSlotPixel(slots: readonly SlotRect[], layers: readonly SlotLayer[], fn: (x: number, y: number, s: SlotSample) => void): void {
  const s: SlotSample = { cover: [0, 0, 0, 0], light: [0, 0, 0] }
  const tmp = [0, 0, 0]
  const empty = servedEmptySlotLayers() ?? layers
  for (const r of paintOrder(slots)) {
    const use = r.empty ? empty : layers
    const x0 = Math.round(r.x), y0 = Math.round(r.y), x1 = Math.round(r.x + r.w), y1 = Math.round(r.y + r.h)
    if (x1 <= x0 || y1 <= y0) continue
    for (let y = y0; y < y1; y++) {
      const uy = ((y + 0.5 - r.y) / r.h) * SLOT_BOX[1]
      for (let x = x0; x < x1; x++) {
        slotBackdropAt(use, bitmapPixels, ((x + 0.5 - r.x) / r.w) * SLOT_BOX[0], uy, s, tmp)
        fn(x, y, s)
      }
    }
  }
}

/**
 * paintSlotBackdrops: the backdrop of each slot (`slots`, device pixels) onto `cover` and `light`, both
 * sized `w` x `h` and cleared here, as the HUD pass reads them: `cover` the covering layer (its color
 * the sRGB encoding of the premultiplied color over its alpha), `light` srgb(L) premultiplied.
 * Returns whether anything was painted.
 */
export function paintSlotBackdrops(cover: HTMLCanvasElement, light: HTMLCanvasElement, w: number, h: number, slots: readonly SlotRect[], layers: readonly SlotLayer[]): boolean {
  for (const c of [cover, light]) {
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
  }
  const cctx = cover.getContext('2d'), lctx = light.getContext('2d')
  if (!cctx || !lctx || w <= 0 || h <= 0) return false
  const ci = cctx.createImageData(w, h), li = lctx.createImageData(w, h)
  let any = false
  forEachSlotPixel(slots, layers, (x, y, s) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const o = (y * w + x) * 4
    const a = s.cover[3]
    if (a > 0) {
      any = true
      for (let i = 0; i < 3; i++) ci.data[o + i] = 255 * srgb(s.cover[i] / a)
      ci.data[o + 3] = 255 * a
    }
    const e = s.light.map(srgb), m = Math.max(e[0], e[1], e[2])
    if (m > 0) {
      any = true
      for (let i = 0; i < 3; i++) li.data[o + i] = (255 * e[i]) / m
      li.data[o + 3] = 255 * m
    }
  })
  cctx.putImageData(ci, 0, 0)
  lctx.putImageData(li, 0, 0)
  return any
}

/**
 * compositeSlotBackdrop: the backdrop of each slot laid on `ctx`'s own pixels in linear light, at
 * `gain` (the HUD Opacity): scene x (1 - a gain) + color x gain, then the light x gain. The video
 * export's corner, which the HUD pass does not reach. Returns whether the backdrop was drawn.
 *
 * `slots` are in the context's CURRENT coordinates (as every other draw on `ctx`): they are mapped
 * through its transform to the device pixels `getImageData` reads. The export paints its HUD in
 * logical units scaled by the frame's density, so taking them as device pixels put the corner's
 * boxes at half their place (left of the reticle at 1080p) and left the corner without them.
 */
export function compositeSlotBackdrop(ctx: CanvasRenderingContext2D, slots: readonly SlotRect[], gain: number): boolean {
  const layers = servedSlotLayers()
  if (!layers || gain <= 0) return false
  for (const r of paintOrder(deviceRects(ctx, slots))) {
    const x0 = Math.max(0, Math.round(r.x)), y0 = Math.max(0, Math.round(r.y))
    const x1 = Math.min(ctx.canvas.width, Math.round(r.x + r.w)), y1 = Math.min(ctx.canvas.height, Math.round(r.y + r.h))
    if (x1 <= x0 || y1 <= y0) continue
    const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0)
    const bw = x1 - x0
    forEachSlotPixel([r], layers, (x, y, s) => {
      if (x < x0 || y < y0 || x >= x1 || y >= y1) return
      const o = ((y - y0) * bw + (x - x0)) * 4
      const a = s.cover[3] * gain
      for (let i = 0; i < 3; i++) {
        const v = linear(img.data[o + i] / 255) * (1 - a) + s.cover[i] * gain + s.light[i] * gain
        img.data[o + i] = 255 * srgb(v)
      }
    })
    ctx.putImageData(img, x0, y0)
  }
  return true
}
