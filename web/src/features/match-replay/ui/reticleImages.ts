// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * reticleImages.ts — the bitmaps the reticle screens draw (the kill marker's burst, the weapons'
 * textured and two-tone quads, the shield screen's glow and burst), loaded from the HUD set as soon
 * as its `reticle-screens.json` answers (`ensureReticleImages`), so they are in memory before a kill
 * or a heat meter plays. Until one loads (or on a HUD set built before it), the quad it belongs to is
 * not drawn; the lines are.
 *
 * A stale file (a HUD set built before the viewer's format) is replaced when the rebuilt one arrives
 * (`ensureReticleScreens` refetches it); its new bitmaps load then (`onReticleScreens`). Before, only
 * the first file's bitmaps were loaded, so the shield screen's glow and burst (new in format 6) never
 * loaded on the launch that rebuilt the set and drew nothing (nit35).
 */
import { ensureReticleScreens, onReticleScreens, reticleBitmapUrls } from '../model/reticleScreens'

const images = new Map<string, HTMLImageElement>()
// Bumped whenever a bitmap finishes loading or fails (`reticleImagesGen`).
let gen = 0

function load(bitmap: string, url: string): HTMLImageElement {
  let img = images.get(bitmap)
  if (!img) {
    img = new Image()
    const settled = () => { gen++ }
    img.addEventListener('load', settled, { once: true })
    img.addEventListener('error', settled, { once: true })
    img.src = url
    images.set(bitmap, img)
  }
  return img
}

/**
 * reticleImagesGen: a number that changes whenever a reticle bitmap arrives (or fails), so a canvas
 * that skips unchanged paints (`ShieldScreen3d`, the reticle and scope layers) repaints once with it.
 */
export function reticleImagesGen(): number {
  return gen
}

/** loadAll: every bitmap the served screens name, loaded (a failed one is skipped). */
function loadAll(): Promise<unknown> {
  if (typeof Image === 'undefined') return Promise.resolve()
  return Promise.all(Object.entries(reticleBitmapUrls()).map(([bitmap, url]) => load(bitmap, url).decode().catch(() => undefined)))
}

// A replaced file's new bitmaps load at once.
onReticleScreens(() => { void loadAll() })

/** reticleImage: the loaded image of a reticle bitmap (tag id), null while it loads or when unknown. */
export function reticleImage(bitmap: string): HTMLImageElement | null {
  const img = images.get(bitmap)
  return img && img.complete && img.naturalWidth > 0 ? img : null
}

let pending: Promise<void> | null = null

/** ensureReticleImages: the screens, then every bitmap they draw, loaded (a failed one is skipped). */
export function ensureReticleImages(): Promise<void> {
  if (pending) return pending
  pending = (async () => {
    await ensureReticleScreens()
    await loadAll()
  })()
  return pending
}
