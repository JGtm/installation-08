// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * oddballPulse.ts — the Oddball skull's screen pulse, `sefc 132b7387`, seen by its carrier in first
 * person (the skull's effect `1bd5f740`, camera mode 1).
 *
 * CONFIRMED (infinite-library oddball-effect-chain.md section 13.5, `libtool tag 132b7387` and the
 * exe walk there):
 * - The weight is w = 1 - 0.846 x^2 - 0.154 x^3 with x = clamp(age / 0.35 s, 0, 1), the layer's
 *   time falloff (flags 0x2a: no camera falloffs; object falloff the constant 1). w is 0 from
 *   0.35 s on. The effect replays every 1 s, event 0 included (section 12.2), so the age is the
 *   time since the last whole second of the effect's loop.
 * - Exposure flash: the boost 2 (stops) times w times the Exposure setting / 100, added to the
 *   frame's exposure after the adaptation, never seen by the meter: pvExposure x 2^(2 w Exposure/100).
 * - Color filter: lerp(1, (0.679, 0.693, 0.978), w) per channel on the tone-mapped, PQ-encoded
 *   color (the composite's psHueSaturationMatrix). No setting scales it.
 * - Edge vignette (`mat eff4d4d6`): alpha = w x Full Screen Effects / 100; it adds
 *   (0.0273, 0.1144, 0.1500) x lin(tex.rgb) x tex.a x alpha^2 (texture `6fed7fbe`, sRGB).
 * - Radial blur: length -0.15 w x Blur / 100, centered on the skull's screen point.
 * - Several screen effect layers combine as: scalars (the exposure boost) keep the largest,
 *   the color filter keeps the darkest per channel (`combineScreenLayers`).
 */

/** The layer's lifetime (s): the time falloff's x = age / lifetime. */
export const ODDBALL_PULSE_LIFETIME_S = 0.35
/** The skull's effect loop (s): the set restarts every second, the pulse with it. */
export const ODDBALL_PULSE_PERIOD_S = 1
/** The layer's exposure boost, in stops (deboost 0). */
export const ODDBALL_PULSE_BOOST = 2
/** The color filter at full weight (layer +0xe4, override mode 0: white override color). */
export const ODDBALL_PULSE_FILTER: readonly [number, number, number] = [0.679, 0.693, 0.978]
/** The vignette material's tint (`eff4d4d6` c[9].rgb). */
export const ODDBALL_VIGNETTE_TINT: readonly [number, number, number] = [0.0273, 0.1144, 0.15]
/** The layer's radial blur (signed: negative samples away from the center). */
export const ODDBALL_PULSE_RADIAL_BLUR = -0.15

/** oddballPulseWeight: the layer's weight `ageS` seconds into the effect's current loop. */
export function oddballPulseWeight(ageS: number): number {
  if (!(ageS >= 0) || ageS >= ODDBALL_PULSE_LIFETIME_S) return 0
  const x = ageS / ODDBALL_PULSE_LIFETIME_S
  return Math.max(0, Math.min(1, 1 - 0.846 * x * x - 0.154 * x * x * x))
}

/**
 * oddballPulseAge: the pulse's age at film time `tS` (seconds), on the same clock the skull's idle
 * effects loop on (`weaponIdleEffects3d`: t = frame / fps, a 1 s event looping on t mod 1), so the
 * pulse starts with the starburst's event 0.
 */
export function oddballPulseAge(tS: number): number {
  const t = Math.max(0, tS)
  return t % ODDBALL_PULSE_PERIOD_S
}

/** One screen effect layer's contribution to the frame: exposure boost and color filter. */
export interface ScreenLayer {
  /** The exposure boost in stops, the Exposure setting already applied. */
  stops: number
  /** The color filter, per channel (1 passes). */
  filter: readonly [number, number, number]
}

/** The pulse at one moment, with every player setting it follows. */
export interface OddballPulseFrame extends ScreenLayer {
  /** The layer's weight, 0..1. */
  w: number
  /** The vignette material's alpha: w x Full Screen Effects / 100. */
  vignetteAlpha: number
  /** The radial blur's signed length: -0.15 w x Blur / 100. */
  radialBlur: number
}

/** The three player settings as the game's multipliers (setting / 100, 0..1). */
export interface ScreenEffectScales {
  exposure: number
  shader: number
  blur: number
}

/** oddballPulseAt: the pulse `ageS` into its loop at the given settings, or null while w is 0. */
export function oddballPulseAt(ageS: number, scales: ScreenEffectScales): OddballPulseFrame | null {
  const w = oddballPulseWeight(ageS)
  if (w <= 0) return null
  const ch = (t: number) => 1 + (t - 1) * w
  return {
    w,
    stops: ODDBALL_PULSE_BOOST * w * scales.exposure,
    filter: [ch(ODDBALL_PULSE_FILTER[0]), ch(ODDBALL_PULSE_FILTER[1]), ch(ODDBALL_PULSE_FILTER[2])],
    vignetteAlpha: w * scales.shader,
    radialBlur: ODDBALL_PULSE_RADIAL_BLUR * w * scales.blur,
  }
}

/**
 * combineScreenLayers: several screen effects in one frame, as the game's accumulator folds them
 * (CONFIRMED, oddball-effect-chain.md 13.5: `0x140b8d60c..0x140b8d743` keeps the largest scalar,
 * `0x140b8d75e..0x140b8d7e3` the smallest filter per channel). Null when there is none.
 */
export function combineScreenLayers(layers: readonly (ScreenLayer | null)[]): ScreenLayer | null {
  let out: { stops: number; filter: [number, number, number] } | null = null
  for (const l of layers) {
    if (!l) continue
    if (!out) {
      out = { stops: l.stops, filter: [l.filter[0], l.filter[1], l.filter[2]] }
      continue
    }
    out.stops = Math.max(out.stops, l.stops)
    for (let i = 0; i < 3; i++) out.filter[i] = Math.min(out.filter[i], l.filter[i])
  }
  return out
}
