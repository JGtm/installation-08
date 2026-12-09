// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * emitterMeter3d.ts — WHAT A SELF-LIT SURFACE GIVES THE EXPOSURE METER (`autoExposure3d`).
 *
 * The game's emissive passes write pvExposure x lum(raw) into their second render target besides
 * their color (shbc 06434015 lines 840-845, 79ef4e0a lines 756-757 and 805, decoder's DXIL read):
 * the luminance of the light the material gives off, at the game's radiance. INFERRED: that target
 * is the image the game's exposure meter histograms, so a room with a big bright sign meters
 * brighter and exposes darker. The view's meter (the lighting-only image, `BakedLight
 * .setLightingOnly`) therefore gets, on an emitter's pixel, that luminance in the view's light
 * units (`lighting.emissionLevel`: the game's radiance 1:1), added to the light the surface
 * receives:
 *  - a lit material (the baked-light graft's lighting-only chunk) adds `METER_GLOW_K` x the
 *    luminance of its own light;
 *  - a see-through glow (an unlit additive or maximum-blended picture, `installGlowMeter`) draws
 *    `METER_GLOW_K` x the luminance of its color, with its own blend: INFERRED, the game's second
 *    target blends as its color target does.
 * `METER_GLOW_K` is the material's game radiance over the light it draws: 1 now that every
 * emitter draws the game's color x force (`lighting.emissionLevel`). It lives in the
 * material's user data (`METER_GLOW_KEY`, written by `mapModel.glowOf`'s users and the glow
 * animator), and in the rows of the batched draws that merge such materials.
 */
import * as THREE from 'three'

/**
 * The luminance weights of the game's lum(raw) (06434015's dot3, line 840): the decoder reads them
 * as about 0.30 / 0.59 / 0.11. INFERRED to be Rec. 601's to three decimals.
 */
export const METER_LUMA: readonly [number, number, number] = [0.299, 0.587, 0.114]

/** The GLSL vec3 of `METER_LUMA`. */
export const METER_LUMA_GLSL = `vec3( ${METER_LUMA.map((v) => v.toFixed(3)).join(', ')} )`

/** The user-data key of a material's meter factor (see the header). */
export const METER_GLOW_KEY = 'meterGlow'

/** The meter's pass, shared by every glow `installGlowMeter` patched: 1 while the meter draws. */
export const meterPass: THREE.IUniform<number> = { value: 0 }

/** setMeterPass switches the patched glows to the meter's image (`Lighting.setLightingOnly`). */
export function setMeterPass(on: boolean): void {
  meterPass.value = on ? 1 : 0
}

/** meterLuma: the luminance of a linear color, by the game's weights. */
export function meterLuma(r: number, g: number, b: number): number {
  return METER_LUMA[0] * r + METER_LUMA[1] * g + METER_LUMA[2] * b
}

/** meterGlowOf: the material's meter factor, 1 when it carries none. */
export function meterGlowOf(m: THREE.Material): number {
  const k = (m.userData as Record<string, unknown> | undefined)?.[METER_GLOW_KEY]
  return typeof k === 'number' && Number.isFinite(k) && k >= 0 ? k : 1
}

/** setMeterGlow records the material's meter factor (see the header). */
export function setMeterGlow(m: THREE.Material, k: number): void {
  m.userData[METER_GLOW_KEY] = k
}

/**
 * meterGlowUniform: a uniform whose value is the material's meter factor at each draw (a getter:
 * the animator's writes land without a sync; a probe copy shares its original's user data).
 */
export function meterGlowUniform(m: THREE.Material): THREE.IUniform<number> {
  return { get value() { return meterGlowOf(m) }, set value(_v: number) { /* read from the material */ } }
}

/**
 * The meter's chunk of a see-through glow (three's basic shader, after its color is final): on the
 * meter's pass, the luminance of what it adds times its factor. `METER_GLOW_K` defaults to the
 * material's own uniform; a batched draw defines it from its row first.
 */
/**
 * The declaration of `uMeterGlow`, guarded: both this chunk and the baked-light graft
 * (`bakedLightShader` apply, which every map material gets, see-through glows included) declare
 * it, and a glow carrying both declared it twice. ANGLE refused the program ("'uMeterGlow' :
 * redefinition"), so every unbatched glow drew nothing (Streets: the 90 holographic sign glows,
 * the MMTA departure board's among them, and 16 others) from 253b0c1b on. The guard makes the
 * second one empty, in either order.
 */
export const METER_GLOW_UNIFORM = /* glsl */ `
#ifndef IT3D_METER_GLOW_UNIFORM
#define IT3D_METER_GLOW_UNIFORM
uniform float uMeterGlow;
#endif`

export const GLOW_METER_HEAD = /* glsl */ `
uniform float uMeterPass;${METER_GLOW_UNIFORM}`
export const GLOW_METER_FRAGMENT = /* glsl */ `
#ifndef METER_GLOW_K
#define METER_GLOW_K uMeterGlow
#endif
if ( uMeterPass > 0.5 ) gl_FragColor.rgb = vec3( METER_GLOW_K * dot( max( gl_FragColor.rgb, vec3( 0.0 ) ), ${METER_LUMA_GLSL} ) );
`

/**
 * injectGlowMeter adds the meter's chunk to a basic shader; false (shader unchanged) when three's
 * shader lacks the lines it goes after.
 */
export function injectGlowMeter(shader: { fragmentShader: string }): boolean {
  if (!shader.fragmentShader.includes('#include <common>') || !shader.fragmentShader.includes('#include <dithering_fragment>')) return false
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${GLOW_METER_HEAD}`)
    .replace('#include <dithering_fragment>', `${GLOW_METER_FRAGMENT}#include <dithering_fragment>`)
  return true
}

/**
 * installGlowMeter gives a see-through glow the meter's chunk (its own factor, the shared pass), on
 * top of whatever its compile hook already does.
 */
export function installGlowMeter(m: THREE.MeshBasicMaterial): void {
  const previous = m.onBeforeCompile
  const previousKey = m.customProgramCacheKey.bind(m)
  const uniforms = { uMeterPass: meterPass, uMeterGlow: meterGlowUniform(m) }
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    if (!injectGlowMeter(shader)) console.warn('3D replay: a glow\'s exposure-meter chunk was not injected')
  }
  m.customProgramCacheKey = () => `${previousKey()}|glow-meter-v1`
}
