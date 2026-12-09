// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * godRays3d.ts — THE GAME'S CREPUSCULAR RAYS (god rays), the post pass 0x14084762c ("PostProcess
 * Crep Rays Passes"), PORTED from infinite-library docs/research/livefire-look-audit.md "God-ray
 * pass" (its section 3 is the spec; every value below is CONFIRMED there unless marked).
 *
 * Settings: the level's fogg crepuscular block (`levelupLightShafts`, himap rayons_crepusculaires.go;
 * Live Fire fogg a6a053d4: flags 3, intensity 1, tint (0.315, 0.376, 0.4), saturation 2, time
 * variation 0.8, decay 0.2, maximum screen distance 200, sample density 0.1, minimum caster 50).
 *
 * cbLightShaftBuffer, as the fill writes it each frame:
 * - ScreenPos: the sun's pixel over the viewport (P = camera + normalize(toward the sun); skipped when
 *   P is behind the camera). No occlusion and no on-screen test.
 * - Color: cos(camera forward, sun) x tint. The fogg intensity is only a gate (> 0); the angular
 *   radius scales a vector normalized before use, so it changes nothing.
 * - RangeClamped: 64 when decay >= 1 or within 1e-4 of it, else min(64, ceil(ln(1/256) / ln(decay))).
 * - NearPlaneDepth: the projected depth of the plane at the minimum caster distance.
 * - MaxDistance, SampleDensity, Saturation, Decay: the fogg's values as stored.
 * Gate (0x1408e6d1c): flags bit 0, intensity > 0, tint not black, decay != 0, cos > 0.
 *
 * The three draws, in order:
 *   1. (9256c8f9 + 3b0dec86) full resolution: only pixels farther than the caster plane (the depth
 *      test against a quad at NearPlaneDepth), out = c + (1 - Saturation)(lum - c), lum weights
 *      (0.3086, 0.6094, 0.0820); the source is the exposed HDR frame.
 *   2. (337b4604) one bilinear tap per texel into 320 x 180.
 *   3. (7b50db46; 4daa3463, the red channel, when |Saturation| < 1e-4) at 320 x 180: a march toward
 *      the sun of at most RangeClamped taps weighted Decay^i, out = Color x the weighted average.
 * The result joins the bloom combine as S3, unweighted and after the bloom tint (`gameBloom3d`).
 *
 * Left out (OPEN in the Library, not invented): the per-angle ray length noise s = lerp(TimeVariation,
 * shaft_intensity, mask_map(...)) whose scroll rate is unread, so s = 1 here (the longest ray); and the
 * temporal accumulation (crepu_temporal_*, an exponential average that leaves a still frame unchanged,
 * INFERRED). Targets: fixed 320 x 180 (whether the game's pixel-sized surfaces scale with the output
 * resolution is OPEN).
 */
import * as THREE from 'three'

/** The fogg crepuscular block as exported (`levelupLightShafts`). */
export interface LightShaftSettings {
  flags: number
  tint: [number, number, number]
  intensity: number
  saturation: number
  timeVariation: number
  decay: number
  maxScreenDistance: number
  sampleDensity: number
  minCasterDistance: number
}

/** eSurface_auxVolumetricLightShafts and its Temp (`exe surfaces`): 320 x 180. */
export const LIGHT_SHAFT_WIDTH = 320
export const LIGHT_SHAFT_HEIGHT = 180

/** lightShaftsOf reads the level's crepuscular block from its scene extras; null when it carries none or a value is malformed. */
export function lightShaftsOf(extras: unknown): LightShaftSettings | null {
  const r = (extras as { levelupLightShafts?: Record<string, unknown> } | null)?.levelupLightShafts
  if (!r || typeof r !== 'object') return null
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const t = Array.isArray(r.tint) && r.tint.length === 3 && r.tint.every((v) => num(v) !== null) ? ([...r.tint] as [number, number, number]) : null
  const f = {
    flags: num(r.flags), intensity: num(r.intensity), saturation: num(r.saturation), timeVariation: num(r.timeVariation), decay: num(r.decay),
    maxScreenDistance: num(r.maxScreenDistance), sampleDensity: num(r.sampleDensity), minCasterDistance: num(r.minCasterDistance),
  }
  if (!t || Object.values(f).some((v) => v === null)) return null
  return { ...(f as { [K in keyof typeof f]: number }), tint: t }
}

/** lightShaftEnabled: the gate's per-level part (flags bit 0, intensity > 0, tint not black, decay != 0). */
export function lightShaftEnabled(s: LightShaftSettings | null): s is LightShaftSettings {
  return !!s && (s.flags & 1) !== 0 && s.intensity > 0 && s.decay !== 0 && (s.tint[0] !== 0 || s.tint[1] !== 0 || s.tint[2] !== 0)
}

/** lightShaftRange: LightShaftRangeClamped (0x1408477f8..0x140847870), 4 at decay 0.2. */
export function lightShaftRange(decay: number): number {
  if (decay >= 1 || Math.abs(decay - 1) <= 0.0001) return 64
  const n = Math.ceil(Math.log(1 / 256) / Math.log(decay))
  return Number.isFinite(n) ? Math.min(64, n) : 64
}

/** One frame's cbLightShaftBuffer: null when the pass is skipped (gate off, sun behind the camera). */
export interface LightShaftFrame {
  /** The sun's screen position in the GL uv convention (v up; the game's is v down, the march is symmetric in it). */
  screen: [number, number]
  color: [number, number, number]
  range: number
  /** The caster plane's depth in the depth texture's [0, 1] range. */
  nearPlaneDepth: number
}

const tmpDir = new THREE.Vector3()
const tmpP = new THREE.Vector3()
const tmpFwd = new THREE.Vector3()

/** lightShaftFrame fills cbLightShaftBuffer for `camera`, `towardSun` pointing from the scene to the sun. */
export function lightShaftFrame(s: LightShaftSettings | null, camera: THREE.PerspectiveCamera, towardSun: THREE.Vector3): LightShaftFrame | null {
  if (!lightShaftEnabled(s) || towardSun.lengthSq() === 0) return null
  const dir = tmpDir.copy(towardSun).normalize()
  camera.getWorldDirection(tmpFwd)
  const vis = tmpFwd.dot(dir)
  // 0x1409b5b48: P = camera + dir; view z >= -1e-4 (behind) returns 0 and skips the pass.
  tmpP.copy(camera.position).add(dir).applyMatrix4(camera.matrixWorldInverse)
  if (!(tmpP.z < -0.0001) || !(vis > 0)) return null
  tmpP.applyMatrix4(camera.projectionMatrix)
  const plane = new THREE.Vector4(0, 0, -s.minCasterDistance, 1).applyMatrix4(camera.projectionMatrix)
  return {
    screen: [0.5 * tmpP.x + 0.5, 0.5 * tmpP.y + 0.5],
    color: [vis * s.tint[0], vis * s.tint[1], vis * s.tint[2]],
    range: lightShaftRange(s.decay),
    nearPlaneDepth: 0.5 * (plane.z / plane.w) + 0.5,
  }
}

/**
 * Draw 1 (3b0dec86 behind 9256c8f9's plane): the far pixels of the exposed frame, saturated. The
 * no-bloom sparks are left out first, as the bloom's firefly tap leaves them out (tNoBloom times
 * uNoBloom, subtracted before the exposure; uNoBloom 0: nothing left out): a held-out generator
 * over the sky never feeds the rays. One program either way (a uniform, no define).
 */
export const SHAFT_CUTOFF_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform sampler2D tDepth;
uniform sampler2D tNoBloom;
uniform float uNoBloom;
uniform float uExposure;
uniform float uNearPlaneDepth;
uniform float uSaturation;
varying vec2 vUv;
void main() {
  if (texture2D(tDepth, vUv).x <= uNearPlaneDepth) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 c = texture2D(tSource, vUv).rgb;
  if (uNoBloom > 0.0) c = max(c - texture2D(tNoBloom, vUv).rgb * uNoBloom, vec3(0.0));
  c *= uExposure;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  float lum = dot(c, vec3(0.3086, 0.6094, 0.0820));
  gl_FragColor = vec4(c + (1.0 - uSaturation) * (lum - c), 1.0);
}`

/** Draw 3 (7b50db46; RED_ONLY: 4daa3463): the decay-weighted march toward the sun, at 320 x 180. */
export const SHAFT_MARCH_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uScreenPos;
uniform vec3 uColor;
uniform float uMaxDistance;
uniform float uSampleDensity;
uniform float uRange;
uniform float uDecay;
uniform vec2 uSize;
varying vec2 vUv;
void main() {
  vec2 d = 2.0 * (uScreenPos - vUv) * uSize;
  // s = lerp(TimeVariation, shaft_intensity, noise) is left out (scroll rate OPEN): s = 1.
  vec2 v = d;
  float L = length(v);
  float Lc = min(L, 4.0 * uMaxDistance);
  float n0 = floor(Lc / (4.0 * uSampleDensity));
  float n = max(1.0, min(min(n0, uRange), 64.0));
  vec2 stp = (L > 0.0 && n0 > 0.0) ? (v / L) * (Lc / min(n0, 64.0)) * 0.5 / uSize : vec2(0.0);
  vec2 uv = vUv;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  float w = 1.0;
  for (int i = 0; i < 64; i++) {
    if (float(i) >= n) break;
    sum += w * texture2D(tSource, uv).rgb;
    wsum += w;
    w *= uDecay;
    uv += stp;
  }
#ifdef RED_ONLY
  gl_FragColor = vec4(uColor * (sum.r / wsum), 1.0);
#else
  gl_FragColor = vec4(uColor * sum / wsum, 1.0);
#endif
}`
