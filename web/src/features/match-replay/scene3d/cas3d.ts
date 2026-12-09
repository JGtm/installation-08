// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * cas3d.ts — THE GAME'S SHARPENING after its TAA ("ApplyCas_PS", Library frame-passes.md section
 * 7.3), ported from the pixel shader `b941f9a3`: the one ApplyCas program that reads two floats
 * from `casConstants1` (x the sharpness, y the bright multiplier), as the setup `0x140846264`
 * writes them (`cas_sharpness x (1 + i / 19 x (cas_progressiveMultiply - 1))`, then
 * `cas_brightSharpnessMult`).
 *
 * Per pixel, from the pixel and its four neighbours:
 *  - the amplitude from the green channel: `sat(min(min, 1 - max) / max)^2`, the reciprocal the
 *    game's approximation (`0x7EF07EBB - bits`);
 *  - a high-pass `4 C - N - W - E - S` per channel, times the sharpness, and times 0.28 more where
 *    it brightens (high-pass > 0);
 *  - `sat(C + sharpness x high-pass x amplitude)`.
 *
 * What this port reads differently, each INFERRED:
 *  - the strength: `cas_sharpness` (0.6) is the Sharpening setting / 100 (the setting's default is
 *    60, CONFIRMED; no store from the setting to `cas_sharpness` was found), and the progressive
 *    index i is 0 (a dynamic-resolution step at native resolution);
 *  - the mask: the game lowers the sharpness by the input's alpha (`1 - max(0.8 max(neighbours'
 *    alpha), own alpha)`); ours carries other marks in alpha (`emissionMark3d`), so the mask is 0;
 *  - the input: the game's runs on the display image (its output is saturated to 0..1); here it
 *    reads the image after the output and grade passes (display-encoded), before SMAA.
 *
 * Jordan sees the sharpening in play (he plays at 100), the evidence the pass runs (2026-12-01).
 * It draws only on frames the TAA draws (the dev toggle, `taa3d`), and once in the warm-up.
 */
import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'

/** `cas_progressiveMultiply` (registered default 2): the factor at the last progressive step. */
export const CAS_PROGRESSIVE_MULTIPLY = 2
/** `cas_brightSharpnessMult` (registered default 0.28): the high-pass that brightens is scaled by it. */
export const CAS_BRIGHT_SHARPNESS_MULT = 0.28
/** The Sharpening setting (id 0x7e, registrar `0x1410cf550`): 0 to 100, default 60 (CONFIRMED). */
export const SHARPENING_MIN = 0
export const SHARPENING_MAX = 100
export const SHARPENING_DEFAULT = 60
/** The setting's step: r9 = 5 at the registration (read as a step by the shields decode, INFERRED). */
export const SHARPENING_STEP = 5
/** The viewer's persisted Sharpening setting (`useReplay3dSharpening`, read by the composer). */
export const SHARPENING_KEY = 'replay-3d-sharpening'

/** isSharpening: a valid Sharpening setting (0 to 100). */
export function isSharpening(value: number): boolean {
  return Number.isFinite(value) && value >= SHARPENING_MIN && value <= SHARPENING_MAX
}

/**
 * casSharpness: the shader's sharpness for a Sharpening setting, `cas_sharpness x (1 + i / 19 x
 * (cas_progressiveMultiply - 1))` with `cas_sharpness` = setting / 100 (INFERRED: 60 gives the
 * registered 0.6) and the progressive index i (0 at native resolution, INFERRED).
 */
export function casSharpness(setting: number, progressiveIndex = 0): number {
  const s = Math.min(SHARPENING_MAX, Math.max(SHARPENING_MIN, setting)) / 100
  return s * (1 + (progressiveIndex / 19) * (CAS_PROGRESSIVE_MULTIPLY - 1))
}

const CAS_FRAGMENT = /* glsl */ `
uniform highp sampler2D tDiffuse;
uniform float uSharpness;
uniform float uBrightMult;
layout(location = 0) out highp vec4 outColor;
void main() {
  ivec2 hi = textureSize(tDiffuse, 0) - 1;
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(tDiffuse, p, 0);
  vec3 n = texelFetch(tDiffuse, clamp(p + ivec2(0, 1), ivec2(0), hi), 0).rgb;
  vec3 w = texelFetch(tDiffuse, clamp(p + ivec2(-1, 0), ivec2(0), hi), 0).rgb;
  vec3 e = texelFetch(tDiffuse, clamp(p + ivec2(1, 0), ivec2(0), hi), 0).rgb;
  vec3 s = texelFetch(tDiffuse, clamp(p + ivec2(0, -1), ivec2(0), hi), 0).rgb;
  // The alpha mask is 0 here (see the header): the amount is the sharpness itself.
  float amount = uSharpness;
  float mn = min(min(min(c.g, e.g), w.g), min(n.g, s.g));
  float mx = max(max(max(c.g, e.g), w.g), max(n.g, s.g));
  float amp = clamp(uintBitsToFloat(0x7EF07EBBu - floatBitsToUint(mx)) * min(mn, 1.0 - mx), 0.0, 1.0);
  amp *= amp;
  vec3 hp = 4.0 * c.rgb - n - w - e - s;
  vec3 k = amount * mix(vec3(1.0), vec3(uBrightMult), vec3(greaterThan(hp, vec3(0.0))));
  outColor = vec4(clamp(c.rgb + k * hp * amp, 0.0, 1.0), c.a);
}`

/**
 * CasPass — the sharpening, read buffer to write buffer. The composer's render decides each frame
 * whether it is in the chain (`enabled`); its uniforms take the setting at once (no recompile).
 */
export class CasPass extends Pass {
  private readonly uniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    uSharpness: { value: casSharpness(SHARPENING_DEFAULT) },
    uBrightMult: { value: CAS_BRIGHT_SHARPNESS_MULT },
  }
  private readonly quad = new FullScreenQuad(new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: CAS_FRAGMENT,
    uniforms: this.uniforms,
    depthTest: false,
    depthWrite: false,
  }))

  /** setSharpening: the viewer's Sharpening setting, 0 to 100 (the game's). */
  setSharpening(setting: number): void {
    this.uniforms.uSharpness.value = casSharpness(setting)
  }

  /** The shader's current sharpness (for live checks). */
  get sharpness(): number {
    return this.uniforms.uSharpness.value
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    this.uniforms.tDiffuse.value = readBuffer.texture
    // A full-screen overwrite: nothing to clear (the target's depth stays as it is).
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    try {
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
      this.quad.render(renderer)
    } finally {
      renderer.autoClear = autoClear
    }
  }

  dispose(): void {
    this.quad.dispose()
    ;(this.quad.material as THREE.Material).dispose()
  }
}
