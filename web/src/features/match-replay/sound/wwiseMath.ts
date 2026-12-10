// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * wwiseMath.ts — the Wwise runtime's own value rules, as Halo Infinite's exe applies them
 * (CONFIRMED, `the infinite-library repo's docs\research\wwise-runtime-math.md`, round 2):
 *
 * - `dbCurveGain`: a dB-scaled curve's (scaling 2) stored value to a linear gain, section 3b
 *   (exe `0x1419b1440`). Curves interpolate in the STORED domain; this is applied after.
 * - `filterCutoffHz`: an LPF/HPF value (0..100) to its Butterworth biquad's cutoff, section 1 (exe
 *   `0x141a1eaf0`, `0x141a0f7a0`, `0x141a0f320`).
 * - `curveShape` / `evalWwiseCurve`: the one curve evaluator (exe `0x1419553a0`), section 6, which
 *   serves RTPC curves and attenuation curves alike, in the STORED domain.
 * - `attenuationVolumeGain`: an attenuation volume curve's (dry, game aux, user aux) stored value
 *   to a linear gain, section 6 (loader `0x1419e3402`-`0x1419e366a`). Not `dbCurveGain`.
 *
 * No Web Audio here: pure numbers, testable (wwiseMath.test.ts).
 */

/** The gain for +4096 dB, the exe's ceiling for a stored y >= 1: beyond float range, so the largest finite number. */
const DB_CEILING_GAIN = Number.MAX_VALUE

/**
 * dbCurveGain — the linear gain of a dB-scaled (scaling 2) curve value y, read in the stored domain:
 * y <= -1 is silence (the exe's -4096 dB floor), -1 < y < 0 is 20 log10(1 + y) dB (gain 1 + y),
 * 0 <= y < 1 is -20 log10(1 - y) dB (gain 1 / (1 - y)), y >= 1 the +4096 dB ceiling. The positive
 * branch corrects wwiser's 20 log10(1 + y): the `dynamic_range` +0.1087 trims are +1.000 dB.
 */
export function dbCurveGain(y: number): number {
  if (!(y > -1)) return 0
  if (y < 0) return 1 + y
  if (y < 1) return 1 / (1 - y)
  return DB_CEILING_GAIN
}

/**
 * The game parameters that gate a step's world layers (FNV-1 of the lowercase name; `libtool sound
 * a25b3e34 -tree`, `sound -who-plays -props 13ffa253`, `sound -rtpc`): team_allegiance (STMG
 * default 1), occlusion (STMG default 0) and height_above_listener.
 */
export const TEAM_ALLEGIANCE_ID = 'd4d4bef6'
export const OCCLUSION_ID = '0af62540'
export const HEIGHT_ABOVE_LISTENER_ID = '006c582d'

/** One RTPC curve as the sound manifests write it (`wwise.CurveRTPC`), the fields a volume read needs. */
export interface RtpcVolumeCurve {
  rtpcId: string
  param: string
  scaling: number
  points: ReadonlyArray<readonly [number, number, number]>
}

/**
 * rtpcVolumeGain — the linear gain of every volume curve (scaling 2, `dbCurveGain`) whose game
 * parameter has a value in `values` (by its id, 8 hex digits), multiplied. A curve whose parameter
 * has no value is skipped (no guess): its layer keeps its authored level there.
 */
export function rtpcVolumeGain(curves: readonly RtpcVolumeCurve[] | null | undefined, values: Readonly<Record<string, number>>): number {
  let gain = 1
  for (const c of curves ?? []) {
    const x = values[c.rtpcId]
    if (x === undefined || c.param !== 'volume' || c.scaling !== 2) continue
    gain *= dbCurveGain(evalWwiseCurve(c.points, x))
  }
  return gain
}

/** Wwise's AkCurveInterpolation ids, as the banks store them in each point's third column. */
export const AK_CURVE = {
  Log3: 0,
  Sine: 1,
  Log1: 2,
  InvSCurve: 3,
  Linear: 4,
  SCurve: 5,
  Exp1: 6,
  SineRecip: 7,
  Exp3: 8,
  Constant: 9,
} as const

/**
 * curveShape — the shape of one curve segment at t in 0..1 (the segment's value is y0 + (y1 - y0) *
 * shape), as the exe's segment setup (`0x14199d350`) and evaluator (`0x1419553a0`) apply it
 * (CONFIRMED, wwise-runtime-math.md section 6; wwiser's renderer agrees). Log1, Exp1 and InvSCurve
 * were read wrong before (1 - (1 - t)^2, t^2, an asin form). Sine uses Math.sin where the exe uses a
 * polynomial of it. An unknown id reads as linear.
 */
export function curveShape(interp: number, t: number): number {
  switch (interp) {
    case AK_CURVE.Log3:
      return 1 - (1 - t) ** 3
    case AK_CURVE.Sine:
      return Math.sin((Math.PI * t) / 2)
    case AK_CURVE.Log1:
      return (3 * t - t * t) / 2
    case AK_CURVE.InvSCurve:
      return t <= 0.5 ? Math.sin(Math.PI * t) / 2 : 1 - Math.sin(Math.PI * (1 - t)) / 2
    case AK_CURVE.SCurve:
      return (1 - Math.cos(Math.PI * t)) / 2
    case AK_CURVE.Exp1:
      return (t + t * t) / 2
    case AK_CURVE.SineRecip:
      return 1 - Math.cos((Math.PI * t) / 2)
    case AK_CURVE.Exp3:
      return t ** 3
    case AK_CURVE.Constant:
      return 0
    default:
      return t
  }
}

/** A curve point as the manifests write it: [x, stored y, AkCurveInterpolation to the next point]. */
export type WwiseCurvePoint = readonly [number, number, number]

/**
 * evalWwiseCurve — a curve's STORED value at x. The segment's shape is the one on its LEFT point.
 * Below the first point and past the last the end value holds (the loader's -FLT_MAX / +FLT_MAX
 * sentinels, CONFIRMED): there is no cutoff in the curve itself. No point reads 0.
 */
export function evalWwiseCurve(points: readonly WwiseCurvePoint[], x: number): number {
  const n = points.length
  if (n === 0) return 0
  if (x <= points[0][0]) return points[0][1]
  if (x >= points[n - 1][0]) return points[n - 1][1]
  let i = 0
  while (points[i + 1][0] < x) i++
  const [x0, y0, interp] = points[i]
  const [x1, y1] = points[i + 1]
  if (!(x1 > x0)) return y1
  return y0 + (y1 - y0) * curveShape(interp, (x - x0) / (x1 - x0))
}

/**
 * attenuationVolumeGain — the linear gain of an attenuation VOLUME curve's (dry, game aux, user
 * aux) stored value y, interpolated in the stored domain first (CONFIRMED, loader `0x1419e3618`-
 * `0x1419e3653`): scaling 2 adds 1.0 to every point, so the curve holds linear gain 1 + y,
 * interpolated in gain with no conversion after (the shapes are affine in y, so interpolating y and
 * adding 1 is the same); scaling 0 is dB, interpolated in dB, then 10^(y/20). Not `dbCurveGain`,
 * which is the RTPC rule. A gain under 0 (y below -1) is silence.
 */
export function attenuationVolumeGain(y: number, scaling = 2): number {
  if (scaling === 0) return 10 ** (y / 20)
  return Math.max(0, 1 + y)
}

/** A filter value at or under this is no filter at all (the exe's `comiss [rcx+4], 0.1` / `setbe`). */
export const FILTER_BYPASS_VALUE = 0.1

/** Q of the game's 2nd-order Butterworth biquad, linear (1 / sqrt 2, the exe's 1.4142135 at `0x143d12ff8`). */
export const FILTER_BUTTERWORTH_Q = Math.SQRT1_2

/**
 * The same Q as a Web Audio `BiquadFilterNode.Q` for 'lowpass'/'highpass': those two types read Q
 * in dB (Web Audio spec: the Audio EQ Cookbook with Q_lin = 10^(Q/20)), so Butterworth is -3.01.
 */
export const WEB_AUDIO_BUTTERWORTH_Q_DB = 20 * Math.log10(FILTER_BUTTERWORTH_Q)

/** The engine's sample rate the cutoff is clamped against (the exe's `[0x144419308]`, 48000). */
const ENGINE_RATE_HZ = 48_000

/**
 * filterCutoffHz — the biquad cutoff, Hz, of a Wwise LPF or HPF value (0..100, clamped), or null
 * when the value bypasses the filter (<= 0.1). The map `f` (exe `0x141a1eaf0`) is linear from
 * 20000 Hz at 0 to 7000 Hz at 30, then falls by 2^0.124328 per step to 16.8 Hz at 100, held under
 * 0.45 x 48000; LPF uses f(v), HPF f(100 - v). LPF 10 is 15667 Hz, HPF 10 is 39.8 Hz.
 */
export function filterCutoffHz(kind: 'lowpass' | 'highpass', value: number): number | null {
  const v = Math.min(Math.max(value, 0), 100)
  if (v <= FILTER_BYPASS_VALUE) return null
  const x = kind === 'lowpass' ? v : 100 - v
  const f = x < 30 ? (30 - x) * 433.33334 + 7000 : 16.797443 * 2 ** (0.124328 * (100 - x))
  return Math.min(f, 0.45 * ENGINE_RATE_HZ)
}

/**
 * FILTER_RAMP_S — the time a filter value change ramps over: 8 audio buffers (CONFIRMED, the exe's
 * `[0x144419318]` = 8) of 1024 frames at 48 kHz. The 1024-frame buffer is INFERRED (Wwise's
 * default; the game's own setting is not read).
 */
export const FILTER_RAMP_S = (8 * 1024) / ENGINE_RATE_HZ
