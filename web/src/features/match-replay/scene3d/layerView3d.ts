// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

/**
 * THE LAYER VIEW DIAGNOSTIC: `window.__it3dLayerView` (dev only, unset by default) shows one term of
 * the render pipeline alone on the same camera, for stills of a frame "taken apart":
 * - `'albedo'`: every grafted surface writes its resolved base color (`diffuseColor.rgb` after the
 *   layer blend, before the metal split), no light, no AO, no haze, no bloom, at the view's own
 *   exposure with the level exposure off (`Lighting.layerViewExposure`);
 * - `'lighting'`: the lit shaders as normal with the diffuse color forced to a mid gray (0.5 linear)
 *   before the lights; the specular color is left as is (a metal's F0 still carries its albedo);
 *   haze and the volumetric pass off, everything else (sun, shadows, probes, lamps, AO, auto
 *   exposure, bloom) as normal;
 * - `'fog'`: every grafted surface writes black before the haze, so what remains is the haze's own
 *   light: the level fog and depth fog in-scatter, the atmosphere pass's in-scatter, the volumetric
 *   march and the bloom's light shafts, at the frame's normal exposure; AO off;
 * - `'normals'`: the view-space shading normal after the normal maps as color (n x 0.5 + 0.5),
 *   with the albedo view's frame settings.
 * Only the baked-light graft's materials (map, Forge layer, players, first-person rig) take the
 * view; the sky, glows, particles and decals draw as they always do.
 *
 * One shared uniform (`uLayerView`, 0 when unset) in the baked graft's existing program: no program
 * variant, no pass added. Assigning the hook (or `window.__it3dSetLayerView(name | null)`) wakes a
 * resting view, so it applies on a paused frame without a reload.
 */

export type LayerView = 'albedo' | 'lighting' | 'fog' | 'normals'

const CODES: Record<LayerView, number> = { albedo: 1, lighting: 2, fog: 3, normals: 4 }

/** The shared uniform every baked-light program reads (`bakedLightShader` apply). */
export const LAYER_VIEW_UNIFORMS = {
  uLayerView: { value: 0 },
}

export const LAYER_VIEW_PARS = '\nuniform float uLayerView;\n'

/** Before the lights (after `lights_physical_fragment`): the lighting view's neutral diffuse color. */
export const LAYER_VIEW_BEFORE_LIGHTS = /* glsl */ `
if (uLayerView > 1.5 && uLayerView < 2.5) material.diffuseColor = vec3(0.5);
`

/** After `opaque_fragment`, before the level fog and tone mapping: the albedo, fog and normals writes. */
export const LAYER_VIEW_APPLY = /* glsl */ `
if (uLayerView > 0.5) {
  if (uLayerView < 1.5) gl_FragColor.rgb = diffuseColor.rgb;
  else if (uLayerView > 2.5 && uLayerView < 3.5) gl_FragColor.rgb = vec3(0.0);
  else if (uLayerView > 3.5) gl_FragColor.rgb = normalize(normal) * 0.5 + 0.5;
}
`

/**
 * The same writes for a shader that declares no `normal` (three's basic shader: the unlit glows and
 * signs): the normals view is left out. With `LAYER_VIEW_APPLY` there the fragment did not compile
 * and the surface drew nothing (Streets' GAUSS billboard, FREE and the ramen panel, 2026-12-10).
 */
export const LAYER_VIEW_APPLY_UNLIT = /* glsl */ `
if (uLayerView > 0.5) {
  if (uLayerView < 1.5) gl_FragColor.rgb = diffuseColor.rgb;
  else if (uLayerView > 2.5 && uLayerView < 3.5) gl_FragColor.rgb = vec3(0.0);
}
`

/** layerViewApply: the writes for a fragment shader, by whether it declares `normal` (three's `normal_fragment_begin`). */
export function layerViewApply(fragmentShader: string): string {
  return fragmentShader.includes('#include <normal_fragment_begin>') ? LAYER_VIEW_APPLY : LAYER_VIEW_APPLY_UNLIT
}

declare global {
  interface Window {
    __it3dLayerView?: LayerView | null
    __it3dSetLayerView?: (name: LayerView | null) => void
  }
}

let installed = false
let current: LayerView | null = null

function isLayerView(v: unknown): v is LayerView {
  return typeof v === 'string' && v in CODES
}

/** installLayerView defines `window.__it3dLayerView` (an accessor that wakes the view) and its setter. */
export function installLayerView(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  const prior = (window as { __it3dLayerView?: unknown }).__it3dLayerView
  current = isLayerView(prior) ? prior : null
  Object.defineProperty(window, '__it3dLayerView', {
    configurable: true,
    get: () => current,
    set: (v: unknown) => {
      current = isLayerView(v) ? v : null
      window.__it3dWake?.()
    },
  })
  window.__it3dSetLayerView = (name) => { window.__it3dLayerView = name }
}

/** syncLayerView: the view asked for (null when unset), its uniform set; installs the hook on first call. */
export function syncLayerView(): LayerView | null {
  if (!installed) installLayerView()
  LAYER_VIEW_UNIFORMS.uLayerView.value = current ? CODES[current] : 0
  return current
}
