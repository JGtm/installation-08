// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * colorGrade3d.ts — THE LEVEL'S DWS COLOR GRADE: the dwsg Camera FX Color Grading block
 * (`levelupSky.cameraFx.grade`, himap camerafx_dwsg.go), as the game's LUT bake applies it ahead of
 * LUT1 (Library look-audit-exposure.md Q2/Q3, tonemap-grade.md section 2, CONFIRMED).
 *
 * The constants are the exe's fill of cbPostprocessDWSColorGradingParameters (0x1406935f0):
 * exposure as 2^Exposure, the midpoint as ln(mid + 1e-4), Lift, Gain and Gamma each minus their own
 * mean plus their Luma, gamma passed as 1 / (... + screen_brightness_adjustment, default 0).
 * The shader, per lattice point on the linear light x (1 = paper white): exposure, saturation about
 * the (0.25, 0.5, 0.25) mean, contrast exp((ln(x + 1e-5) - m) c + m), lift L + (1 - L) x, gain x G,
 * gamma x ^ (1/gamma); then Weight lerps the PQ code of the result (saturated) into LUT1's
 * coordinate, from the ungraded PQ code. `dwsLutCoord` is that coordinate; `DWS_GRADE_GLSL` is its
 * twin, term for term, for the game grade pass (postFx3d `GAME_GRADE_FRAGMENT`).
 */

/** The Color Grading fields as stored, by the Library's names. */
export interface DwsGradeFields {
  weight: number
  exposure: number
  saturation: number
  contrast: number
  contrastMidpoint: number
  lift: readonly [number, number, number]
  liftLuma: number
  gamma: readonly [number, number, number]
  gammaLuma: number
  gain: readonly [number, number, number]
  gainLuma: number
}

/** The shader's constants (cbPostprocessDWSColorGradingParameters), as the exe fills them. */
export interface DwsGradeConstants {
  weight: number
  twoToExposure: number
  saturation: number
  contrast: number
  /** ln(Contrast Midpoint + 1e-4). */
  contrastMidpoint: number
  lift: [number, number, number]
  oneOverGamma: [number, number, number]
  gain: [number, number, number]
}

/** Weight 0: the grade leaves LUT1's coordinate as it is (a map without a dwsg grade). */
export const DWS_GRADE_NEUTRAL: DwsGradeConstants = {
  weight: 0, twoToExposure: 1, saturation: 1, contrast: 1, contrastMidpoint: Math.log(0.5 + 1e-4),
  lift: [0, 0, 0], oneOverGamma: [1, 1, 1], gain: [1, 1, 1],
}

/** FLT_MAX, what the exe stores for a gamma channel whose denominator is exactly 0. */
const FLT_MAX = 3.4028234663852886e38

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const vec3 = (v: unknown): [number, number, number] | null => {
  if (!Array.isArray(v) || v.length !== 3) return null
  const [a, b, c] = v.map(num)
  return a === null || b === null || c === null ? null : [a, b, c]
}

/** readDwsGrade reads the stored fields from a map's scene extras; null when the GLB has none or one is unreadable. */
export function readDwsGrade(extras: unknown): DwsGradeFields | null {
  const g = (extras as { levelupSky?: { cameraFx?: { grade?: Record<string, unknown> } } } | null)?.levelupSky?.cameraFx?.grade
  if (!g) return null
  const lift = vec3(g.lift), gamma = vec3(g.gamma), gain = vec3(g.gain)
  const scalars = ['weight', 'exposure', 'saturation', 'contrast', 'contrastMidpoint', 'liftLuma', 'gammaLuma', 'gainLuma'].map((k) => num(g[k]))
  if (!lift || !gamma || !gain || scalars.some((s) => s === null)) return null
  const [weight, exposure, saturation, contrast, contrastMidpoint, liftLuma, gammaLuma, gainLuma] = scalars as number[]
  return { weight, exposure, saturation, contrast, contrastMidpoint, lift, liftLuma, gamma, gammaLuma, gain, gainLuma }
}

const mean = (v: readonly [number, number, number]) => (v[0] + v[1] + v[2]) / 3
const tint = (v: readonly [number, number, number], luma: number): [number, number, number] => {
  const m = mean(v)
  return [v[0] - m + luma, v[1] - m + luma, v[2] - m + luma]
}

/** dwsGradeConstants: the exe's fill (0x1406935f0); `brightness` is screen_brightness_adjustment (default 0). */
export function dwsGradeConstants(f: DwsGradeFields, brightness = 0): DwsGradeConstants {
  const g = tint(f.gamma, f.gammaLuma)
  return {
    weight: f.weight,
    twoToExposure: Math.pow(2, f.exposure),
    saturation: f.saturation,
    contrast: f.contrast,
    contrastMidpoint: Math.log(f.contrastMidpoint + 1e-4),
    lift: tint(f.lift, f.liftLuma),
    oneOverGamma: g.map((c) => (c + brightness === 0 ? FLT_MAX : 1 / (c + brightness))) as [number, number, number],
    gain: tint(f.gain, f.gainLuma),
  }
}

/** dwsGradeOf: a map's DWS grade constants from its scene extras, null when it carries no readable grade. */
export function dwsGradeOf(extras: unknown): DwsGradeConstants | null {
  const fields = readDwsGrade(extras)
  return fields ? dwsGradeConstants(fields) : null
}

/** ST.2084 encode of a value in units of 10000 nits (postFx3d PQ_GLSL). */
export function pqEncode(c: number): number {
  const t = Math.pow(Math.max(c, 0), 0.1593017578125)
  return Math.pow((18.8515625 * t + 0.8359375) / (1 + 18.6875 * t), 78.84375)
}

/** dwsGradeLinear: the grade on linear light (1 = paper white), steps 1 to 7 of the bake. */
export function dwsGradeLinear(rgb: readonly [number, number, number], k: DwsGradeConstants): [number, number, number] {
  const e = rgb.map((c) => c * k.twoToExposure)
  const w = 0.25 * e[0] + 0.5 * e[1] + 0.25 * e[2]
  return e.map((c, i) => {
    const s = w + k.saturation * (c - w)
    const x = Math.exp((Math.log(Math.max(s, 0) + 1e-5) - k.contrastMidpoint) * k.contrast + k.contrastMidpoint)
    const lifted = k.lift[i] + (1 - k.lift[i]) * x
    return Math.pow(Math.max(lifted * k.gain[i], 0), k.oneOverGamma[i])
  }) as [number, number, number]
}

/** dwsLutCoord: LUT1's PQ coordinate for linear light `rgb` (1 = paper white), z = paperWhite x 1e-4. */
export function dwsLutCoord(rgb: readonly [number, number, number], k: DwsGradeConstants, z: number): [number, number, number] {
  const post = dwsGradeLinear(rgb, k)
  return rgb.map((c, i) => {
    const pre = pqEncode(c * z)
    const graded = Math.min(Math.max(pqEncode(post[i] * z), 0), 1)
    return pre + k.weight * (graded - pre)
  }) as [number, number, number]
}

/** The GLSL twin of `dwsGradeLinear` and `dwsLutCoord`; needs PQ_GLSL's pqEncode before it. */
export const DWS_GRADE_GLSL = `
uniform float uDwsWeight;
uniform float uDwsTwoToExposure;
uniform float uDwsSaturation;
uniform float uDwsContrast;
uniform float uDwsContrastMidpoint;
uniform vec3 uDwsLift;
uniform vec3 uDwsOneOverGamma;
uniform vec3 uDwsGain;
vec3 dwsGradeLinear(vec3 rgb) {
  vec3 e = rgb * uDwsTwoToExposure;
  float w = dot(e, vec3(0.25, 0.5, 0.25));
  vec3 s = w + uDwsSaturation * (e - w);
  vec3 x = exp((log(max(s, 0.0) + 1e-5) - uDwsContrastMidpoint) * uDwsContrast + uDwsContrastMidpoint);
  vec3 lifted = uDwsLift + (1.0 - uDwsLift) * x;
  return pow(max(lifted * uDwsGain, 0.0), uDwsOneOverGamma);
}
vec3 dwsLutCoord(vec3 rgb, float z) {
  vec3 post = dwsGradeLinear(rgb);
  vec3 pre = vec3(pqEncode(rgb.r * z), pqEncode(rgb.g * z), pqEncode(rgb.b * z));
  vec3 graded = clamp(vec3(pqEncode(post.r * z), pqEncode(post.g * z), pqEncode(post.b * z)), 0.0, 1.0);
  return pre + uDwsWeight * (graded - pre);
}`

/** dwsGradeUniformValues: the constants by the uniform names `DWS_GRADE_GLSL` declares. */
export function dwsGradeUniformValues(k: DwsGradeConstants): Record<string, number | [number, number, number]> {
  return {
    uDwsWeight: k.weight, uDwsTwoToExposure: k.twoToExposure, uDwsSaturation: k.saturation, uDwsContrast: k.contrast,
    uDwsContrastMidpoint: k.contrastMidpoint, uDwsLift: k.lift, uDwsOneOverGamma: k.oneOverGamma, uDwsGain: k.gain,
  }
}
