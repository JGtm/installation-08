// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * A CLUMP'S ROUGHNESS OVER DISTANCE (`LayeredInfo.rugositeDistance`, himap couches_touffe.go).
 *
 * The clump shaders that declare the wsb remaps (bd7bb1c4 on Live Fire, pixel program 03dfe9db
 * L1044-L1053) remap the control map's red twice and blend by the camera distance:
 *   near = R x wsb_roughnessRemapNear_white + _black   (the layer's `matiere`, controlOf)
 *   far  = R x wsb_roughnessRemapFar_white + _black
 *   t    = saturate((viewDist - wsb_blendDistNearRoughness) / (wsb_blendDistFarRoughness - _Near))
 *   roughness = lerp(near, far, t)
 * viewDist is TEXCOORD2.w, |world - camera| from vertex program 1bd827a8. The game then lerps from
 * the instance's own roughness byte by a height weight that is 1 when the instance height blends
 * are 0 (Live Fire's 675a9576); that blend is not drawn (docs/TODO.md).
 *
 * The far pair is in `matiere`'s convention: [Blanc, Noir] with roughness = mix(Noir, Blanc, R).
 */

/** `couches.rugositeDistance`: far Blanc, far Noir, near distance, far distance. */
export type ClumpRoughDistance = [number, number, number, number]

/** roughnessAtDistance: CPU mirror of ROUGH_DISTANCE_APPLY. near: the layer's [Blanc, Noir]. */
export function roughnessAtDistance(near: readonly [number, number], d: ClumpRoughDistance, red: number, viewDistance: number): number {
  const n = near[1] + (near[0] - near[1]) * red
  const f = d[1] + (d[0] - d[1]) * red
  const t = Math.min(Math.max((viewDistance - d[2]) / Math.max(d[3] - d[2], 1e-6), 0), 1)
  return n + (f - n) * t
}

/** The program's uniform: (far Blanc, far Noir, near distance, far distance). */
export function roughDistanceUniforms(d: ClumpRoughDistance): { uRoughDist: { value: ClumpRoughDistance } } {
  return { uRoughDist: { value: [...d] as ClumpRoughDistance } }
}

/** The fragment's declaration, after three's common chunk. */
export const ROUGH_DISTANCE_HEAD = '\nuniform vec4 uRoughDist;'

/**
 * Inserted before metalnessmap_fragment, after LAYER_INJECTIONS set roughnessFactor to the
 * layers' (the near remap): the far remap of layer 0's control red (Channels 5 keeps it in .b) and
 * the distance blend. The game divides by the distances' gap as is; the floor only keeps a zero gap
 * finite (a step either way).
 */
export const ROUGH_DISTANCE_APPLY = /* glsl */ `
if (L_HAS_CTL(0) > 0.5) {
  float roughRed = layerControlAt(uCtl0, 0).b;
  float roughFar = mix(uRoughDist.y, uRoughDist.x, roughRed);
  float roughT = clamp((length(vViewPosition) - uRoughDist.z) / max(uRoughDist.w - uRoughDist.z, 1e-6), 0.0, 1.0);
  roughnessFactor = mix(roughnessFactor, roughFar, roughT);
}
`

const ROUGH_DISTANCE_AT = '#include <metalnessmap_fragment>'

let roughWarningShown = false

/**
 * applyRoughDistance grafts the distance blend onto a layered program (layeredMaterial's
 * onBeforeCompile, after LAYER_INJECTIONS). A program missing an anchor is left as it was.
 */
export function applyRoughDistance(shader: { fragmentShader: string }): boolean {
  if (!shader.fragmentShader.includes('#include <common>') || !shader.fragmentShader.includes(ROUGH_DISTANCE_AT)) {
    if (import.meta.env.DEV) throw new Error('[clump roughness] a three.js anchor of the distance roughness is missing')
    if (!roughWarningShown) { roughWarningShown = true; console.warn('[clump roughness] a three.js anchor is missing; the clump keeps its near roughness') }
    return false
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${ROUGH_DISTANCE_HEAD}`)
    .replace(ROUGH_DISTANCE_AT, `${ROUGH_DISTANCE_APPLY}${ROUGH_DISTANCE_AT}`)
  return true
}
