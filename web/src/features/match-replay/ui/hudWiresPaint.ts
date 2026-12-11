// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hudWiresPaint.ts — the visor wires (`model/hudWires.ts`) painted once into a light canvas for the 3D
 * view's HUD pass (`hudLight3d`, slot 'wires'), which adds it over the scene in linear light across
 * the HUD's box (the 3840 x 2160 canvas laid over it, no warp), at the HUD Opacity. The wires are
 * static, so the canvas is painted once when the screen, its meshes and its bitmaps are in, and kept.
 */
import { HUD_WIRES_GROUPS, HUD_WIRES_SCREEN, HUD_WIRES_URL, parseHudWires, rasterizeWires, type HudWireMesh } from '../model/hudWires'
import { hudScreenPart, servedBitmapSize } from '../model/reticleScreens'
import { screenLightQuads } from '../model/shieldScreen'
import { bitmapPixels } from './slotBackdropPaint'

/** Pixels per HUD canvas unit of the painted canvas (1920 x 1080). */
const WIRES_K = 0.5
const CANVAS_W = 3840
const CANVAS_H = 2160

let meshes: Record<string, HudWireMesh> | null = null
let fetching: Promise<void> | null = null
let painted: { part: object; canvas: HTMLCanvasElement | null } | null = null

/** ensureHudWireMeshes: the served meshes, fetched once (a missing file leaves them null: nothing drawn). */
export function ensureHudWireMeshes(): Promise<void> {
  if (meshes || fetching) return fetching ?? Promise.resolve()
  fetching = (async () => {
    try {
      const res = await fetch(HUD_WIRES_URL)
      if (res.ok) meshes = parseHudWires(await res.json())
    } catch {
      // Not served (a HUD set before the wires): nothing drawn.
    } finally {
      fetching = null
    }
  })()
  return fetching
}

const srgb = (v: number) => { const c = v > 1 ? 1 : v < 0 ? 0 : v; return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055 }

/**
 * hudWiresCanvas: the wires' light canvas (srgb(L) premultiplied, as the HUD pass reads a light), null
 * until the screen, the meshes and the bitmaps are in (`ensureHudWireMeshes`, `ensureReticleImages`).
 */
export function hudWiresCanvas(): HTMLCanvasElement | null {
  const part = hudScreenPart(HUD_WIRES_SCREEN)
  if (!part || !meshes || typeof document === 'undefined') return null
  if (painted?.part === part) return painted.canvas
  const quads = HUD_WIRES_GROUPS.flatMap((g) => screenLightQuads(part, g, servedBitmapSize))
  if (!quads.length || quads.some((q) => !bitmapPixels(q.bitmap))) return null
  const w = Math.round(CANVAS_W * WIRES_K), h = Math.round(CANVAS_H * WIRES_K)
  const light = new Float32Array(w * h * 3)
  const drawn = rasterizeWires(quads, meshes, bitmapPixels, light, w, h, WIRES_K)
  let canvas: HTMLCanvasElement | null = null
  if (drawn > 0) {
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const img = ctx.createImageData(w, h)
      for (let i = 0, o = 0; i < w * h; i++, o += 4) {
        const r = srgb(light[3 * i]), g = srgb(light[3 * i + 1]), b = srgb(light[3 * i + 2])
        const m = Math.max(r, g, b)
        if (m <= 0) continue
        img.data[o] = (255 * r) / m; img.data[o + 1] = (255 * g) / m; img.data[o + 2] = (255 * b) / m; img.data[o + 3] = 255 * m
      }
      ctx.putImageData(img, 0, 0)
    } else canvas = null
  }
  painted = { part, canvas }
  return canvas
}
