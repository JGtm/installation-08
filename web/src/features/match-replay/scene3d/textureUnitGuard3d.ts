// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * textureUnitGuard3d.ts — a visible error when a material needs more texture units than the GPU has.
 *
 * three.js only warns in the console ("THREE.WebGLTextures: Trying to use N texture units while this
 * GPU supports only M") and keeps drawing: the units past the limit are never bound, so whatever they
 * carried (on 2026-11-23, the sun's shadow map on skinned layered map objects) silently reads
 * nothing. That went unseen for hours. This guard turns the first such warning into a banner over the
 * app and a console error, so the next material that crosses the limit is caught on screen.
 */

const MARK = 'THREE.WebGLTextures: Trying to use'
export const BANNER_ID = 'it3d-texture-unit-error'

let installed = false

/** installTextureUnitGuard: wraps console.warn once; the first texture-unit warning shows the banner. */
export function installTextureUnitGuard(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  const warn = console.warn.bind(console)
  console.warn = (...args: unknown[]) => {
    const text = String(args[0] ?? '')
    if (text.startsWith(MARK)) showTextureUnitError(text)
    warn(...args)
  }
}

/** showTextureUnitError: the banner (once per page) and a console error naming the warning. */
export function showTextureUnitError(text: string): void {
  if (typeof document === 'undefined' || document.getElementById(BANNER_ID)) return
  console.error(`3D replay: a material exceeds the GPU's texture units; some surfaces draw wrong. ${text}`)
  const banner = document.createElement('div')
  banner.id = BANNER_ID
  banner.setAttribute('role', 'alert')
  banner.textContent = `Rendering error: a material needs more texture units than this GPU has, so some surfaces draw wrong (${text.replace(MARK, '').trim()}).`
  Object.assign(banner.style, {
    position: 'fixed', top: '8px', left: '50%', transform: 'translateX(-50%)', zIndex: '2147483647',
    maxWidth: 'min(720px, calc(100vw - 32px))', padding: '8px 14px', background: '#b00020', color: '#fff',
    font: '600 13px/1.35 system-ui, sans-serif', borderRadius: '4px', pointerEvents: 'none',
  })
  document.body.appendChild(banner)
}

/** resetTextureUnitGuardForTests: forget the install (the console wrap stays, idempotent). */
export function resetTextureUnitGuardForTests(): void {
  installed = false
  document.getElementById(BANNER_ID)?.remove()
}
