// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
const PAPER_WHITE_NITS = 100

/** The pre-grade knee tone map parameters (psPreGradeTonemapAndPaperWhite .x, .y, .z). The knee is CONFIRMED hardcoded (.x 10, .y 50). */
export interface PreGradeParams {
  /** kneeStart: below this the tone map is linear (psPreGradeTonemapAndPaperWhite.x). */
  kneeStart: number
  /** kneeEnd: the tone map's asymptote (psPreGradeTonemapAndPaperWhite.y). */
  kneeEnd: number
  /** paperWhite: the white point in nits, the PQ encode's normalization (psPreGradeTonemapAndPaperWhite.z). INFERRED. */
  paperWhiteNits: number
}

/** The default parameters: INFERRED from Recharge's LUT diagonal (SOLVED.md 3812-3861). */
export const DEFAULT_PRE_GRADE: PreGradeParams = {
  // CONFIRMED hardcoded in the game (Library tonemap-port.md, composite_hdr_0x55953c.asm); was 4 / 100.
  kneeStart: 10,
  kneeEnd: 50,
  paperWhiteNits: PAPER_WHITE_NITS,
}

/**
 * preGradeToneMap applies the game's pre-grade knee tone map to a linear HDR value: linear below
 * kneeStart, an exponential approach to kneeEnd above (listing 700-750).
 */
export function preGradeToneMap(c: number, kneeStart: number, kneeEnd: number): number {
  if (c < kneeStart) return c
  const span = kneeEnd - kneeStart
  if (span <= 0) return kneeStart
  return kneeStart + span * (1 - Math.exp(-(c - kneeStart) / span))
}

/**
 * pqEncode encodes a linear light value in [0, 1] (already normalized to the white point, i.e.
 * c = nits / paperWhiteNits) to the PQ (SMPTE ST 2084) display code value (listing 752-793).
 * The constants are the standard m1, m2, c1, c2, c3.
 */
export function pqEncode(c: number): number {
  if (c <= 0) return 0
  const m1 = 0.1593017578125
  const m2 = 78.84375
  const c1 = 0.8359375
  const c2 = 18.8515625
  const c3 = 18.6875
  const t = Math.pow(c, m1)
  return Math.pow((c2 * t + c1) / (1 + c3 * t), m2)
}

/**
 * pqDecode decodes a PQ display code value in [0, 1] back to linear light normalized to the white
 * point (the inverse of pqEncode). Used to read the LUT sample (which is PQ-encoded) back to nits
 * for display.
 */
export function pqDecode(pq: number): number {
  if (pq <= 0) return 0
  const m1 = 0.1593017578125
  const m2 = 78.84375
  const c1 = 0.8359375
  const c2 = 18.8515625
  const c3 = 18.6875
  const y = Math.pow(pq, 1 / m2)
  const t = (c1 - y) / (y * c3 - c2)
  if (t <= 0) return 0
  return Math.pow(t, 1 / m1)
}

/**
 * gameGradeCoordinate computes the LUT sample coordinate from a linear HDR scene color (the
 * exposed, bloom-added frame before the grade): pre-grade tone map per channel, then PQ encode of
 * (tone-mapped * paperWhite * 1e-4), i.e. tone-mapped normalized to the 10000-nit white point.
 * Returns the three coordinates; the LUT is sampled at 0.5 + scale*(coord - 0.5) per channel
 * (listing 798-819; scale is a uniform, applied in the shader).
 */
export function gameGradeCoordinate(
  r: number, g: number, b: number,
  params: PreGradeParams = DEFAULT_PRE_GRADE,
): [number, number, number] {
  const tr = preGradeToneMap(Math.max(0, r), params.kneeStart, params.kneeEnd)
  const tg = preGradeToneMap(Math.max(0, g), params.kneeStart, params.kneeEnd)
  const tb = preGradeToneMap(Math.max(0, b), params.kneeStart, params.kneeEnd)
  return [pqEncode(tr * params.paperWhiteNits * 1e-4), pqEncode(tg * params.paperWhiteNits * 1e-4), pqEncode(tb * params.paperWhiteNits * 1e-4)]
}

/**
 * srgbToLinear decodes the sRGB-encoded strip bytes to linear PQ codes.
 */
export function srgbToLinear(c: number): number {
  if (c <= 0.04045) return c / 12.92
  return Math.pow((c + 0.055) / 1.055, 2.4)
}

/**
 * linearToSrgb encodes a linear light value to an sRGB display value (the LUT sample, after PQ
 * decode and normalization to the display white, is sRGB-encoded for the render target).
 */
export function linearToSrgb(c: number): number {
  if (c <= 0.0031308) return 12.92 * c
  return 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/**
 * gameGradeOutput transforms a PQ-encoded LUT sample (the grade LUT is baked in PQ, listing
 * 06b11fe7:820-834 and bake d8d54cf5_1d9b922a:143-186) to an sRGB display color: PQ decode to
 * paper-white-relative linear light, then the SDR scale, shoulder, and sRGB encode.
 * The LUT blend weight is 1 and SDR gamma is assumed to be neutral.
 */
export function gameGradeOutput(pqSample: number, paperWhiteNits = PAPER_WHITE_NITS): number {
  const lin = pqDecode(pqSample) * 10000 / paperWhiteNits * 0.43
  // The display knee as drawn (postFx3d.ts displayKnee; shader literal, Library tonemap-port.md stage 8).
  const shoulder = lin < 0.65 ? lin : 0.65 + 0.45 * (1 - Math.exp(-3.205988645553589 * (lin - 0.65)))
  return linearToSrgb(Math.min(1, Math.max(0, shoulder)))
}

/**
 * fullGradeChain runs the whole game grade chain on a linear HDR scene color: pre-grade tone map,
 * PQ encode, LUT lookup (a function of the PQ coordinate, [0,1]^3 -> PQ-encoded value per channel),
 * PQ decode, sRGB encode. The LUT function is injected (the shader samples the texture; the test
 * supplies the Recharge diagonal). Returns the sRGB display color.
 */
export function fullGradeChain(
  r: number, g: number, b: number,
  lut: (coord: [number, number, number]) => [number, number, number],
  params: PreGradeParams = DEFAULT_PRE_GRADE,
): [number, number, number] {
  const coord = gameGradeCoordinate(r, g, b, params)
  const sample = lut(coord)
  return [gameGradeOutput(sample[0], params.paperWhiteNits), gameGradeOutput(sample[1], params.paperWhiteNits), gameGradeOutput(sample[2], params.paperWhiteNits)]
}
