// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * hudWiresPaint.ts — the visor wires (`model/hudWires.ts`) painted into a light canvas for the 3D
 * view's HUD pass (`hudLight3d`, slot 'wires'), at the HUD Opacity. The wires are rastered flat once
 * (they are static) over their region of the HUD canvas, then bent through the shield bar's HUD warp
 * (`HUD_WARP_SHIELD`, `paintWarped`) onto a view-sized canvas, as `ShieldBar3d` does for the bar:
 * the wires screen (subscreen #4a8fbfac) and the bar's (#8ba72744) are stretched siblings of the
 * shield holder 1a714eb8, both 3840 x 2160 (`libtool cui 1a714eb8`, CONFIRMED), so they share its space.
 * INFERRED: the holder's warp is the bar's (the warp is taken per screen; the wires screen names none
 * of its own here).
 */
import { HUD_WARP_SHIELD } from '../model/hudWarp'
import { HUD_WIRES_GROUPS, HUD_WIRES_REGION, HUD_WIRES_SCREEN, HUD_WIRES_URL, parseHudWires, rasterizeWires, type HudWireMesh } from '../model/hudWires'
import { hudScreenPart, servedBitmapSize } from '../model/reticleScreens'
import { screenLightQuads } from '../model/shieldScreen'
import { CPU_2D, paintWarped } from './hudWarpPaint'
import { bitmapPixels } from './slotBackdropPaint'

/** Pixels per HUD canvas unit of the flat raster. */
const WIRES_K = 0.5

let meshes: Record<string, HudWireMesh> | null = null
let fetching: Promise<void> | null = null
let flat: { part: object; canvas: HTMLCanvasElement | null } | null = null
let warped: { key: string; canvas: HTMLCanvasElement } | null = null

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
 * lightToRgba: linear light (RGB floats) as the straight RGBA a light canvas holds (srgb(L) premultiplied:
 * color srgb(L) / m at alpha m, m the largest channel).
 */
export function lightToRgba(light: Float32Array, n: number, out: Uint8ClampedArray): void {
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const r = srgb(light[3 * i]), g = srgb(light[3 * i + 1]), b = srgb(light[3 * i + 2])
    const m = Math.max(r, g, b)
    if (m <= 0) continue
    out[o] = (255 * r) / m; out[o + 1] = (255 * g) / m; out[o + 2] = (255 * b) / m; out[o + 3] = 255 * m
  }
}

/** flatWires: the wires rastered flat over HUD_WIRES_REGION, once per served screen; null until all is in. */
function flatWires(): HTMLCanvasElement | null {
  const part = hudScreenPart(HUD_WIRES_SCREEN)
  if (!part || !meshes || typeof document === 'undefined') return null
  if (flat?.part === part) return flat.canvas
  const quads = HUD_WIRES_GROUPS.flatMap((g) => screenLightQuads(part, g, servedBitmapSize))
  if (!quads.length || quads.some((q) => !bitmapPixels(q.bitmap))) return null
  const R = HUD_WIRES_REGION
  const w = Math.ceil(R.w * WIRES_K), h = Math.ceil(R.h * WIRES_K)
  const light = new Float32Array(w * h * 3)
  const drawn = rasterizeWires(quads, meshes, bitmapPixels, light, w, h, WIRES_K, R.x, R.y)
  let canvas: HTMLCanvasElement | null = null
  if (drawn > 0) {
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', CPU_2D)
    if (ctx) {
      const img = ctx.createImageData(w, h)
      lightToRgba(light, w * h, img.data)
      ctx.putImageData(img, 0, 0)
    } else canvas = null
  }
  flat = { part, canvas }
  warped = null
  return canvas
}

/**
 * hudWiresCanvas: the wires' light canvas for a view `vw` x `vh` CSS pixels at `dpr` (warped, covering
 * the view), null until the screen, the meshes and the bitmaps are in.
 */
export function hudWiresCanvas(vw: number, vh: number, dpr: number): HTMLCanvasElement | null {
  const src = flatWires()
  if (!src || vw <= 0 || vh <= 0) return null
  const key = `${vw}x${vh}@${dpr}`
  if (warped?.key === key) return warped.canvas
  const canvas = warped?.canvas ?? document.createElement('canvas')
  canvas.width = Math.round(vw * dpr)
  canvas.height = Math.round(vh * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  paintWarped(ctx, src, HUD_WIRES_REGION, HUD_WARP_SHIELD, vw, vh, dpr)
  warped = { key, canvas }
  return canvas
}
