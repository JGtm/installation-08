// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * gameCompressor.ts — THE GAME'S COMPRESSOR, sample for sample: the Wwise Compressor (plugin
 * `0x006C0003`) as the game's exe runs it, decoded at the Library
 * (`P:\software\infinite-library\docs\research\wwise-master-compressor.md`: "For I08" and sections
 * 4 and 6; Init `0x141ab18c0`, Execute `0x141ab17d0`, the channel-linked process routine
 * `0x141ab1cf0`; CONFIRMED there unless marked).
 *
 * CHANNEL-LINKED, as the master share set asks (channel link 1, read by the Library, main e33a64a5):
 * per frame the detector takes the MEAN power over the channels, p = (sum of x_ch^2) / channels +
 * 1e-25 (CONFIRMED from the instructions), into ONE detector per compressor: a one-pole mean
 * square with a FIXED 23.2 ms time constant (not a parameter), no look-ahead, a hard knee, the
 * overshoot smoothed in dB by the attack and release. The one gain multiplies every channel, in
 * place, with no delay line (INFERRED: the routine's write-back tail was not traced). With process
 * LFE 1 every channel counts. The output level is applied after the buffer (`applyOutputGain`).
 * The exe takes log10 and 10^x through fast log2/exp2 approximations; the exact functions are used
 * here.
 *
 * This module holds the math only, with no Web Audio in it: the AudioWorklet of the live player
 * (`gameCompressorWorklet.ts`) and the export's offline render (`mixRender.ts`) both run it, and the
 * tests read it directly.
 */

/** The name the worklet processor registers under (`gameCompressorWorklet.ts`). */
export const GAME_COMPRESSOR_PROCESSOR = 'it3d-game-compressor'

/** The compressor's settings, as the share set stores them (output level in dB). */
export interface CompressorSettings {
  thresholdDb: number
  ratio: number
  attackS: number
  releaseS: number
  outputDb: number
}

/** The per-rate constants the exe computes once per parameter change (Init / Execute). */
export interface CompressorCoefficients {
  /** The mean square's one-pole coefficient: exp(-43.066322 / fs), a 23.2 ms constant. */
  cRms: number
  /** exp(-2.2 / (max(attack, 1 ms) * fs)): attack 0 means 1 ms. */
  cAttack: number
  /** exp(-2.2 / (max(release, 1 ms) * fs)). */
  cRelease: number
  /** 1 / ratio - 1: the gain in dB per dB over the threshold. */
  slope: number
}

/** The RMS constant of the exe (`0x1439fe9e8`), in 1/s. */
const RMS_RATE = 43.066322
/** The exe's floors: the time floor of attack and release, and the power floor. */
const MIN_TIME_S = 0.001
const POWER_FLOOR = 1e-25
/** Below this exponent (g = gain dB / 20) the exe writes a gain of exactly 0. */
const GAIN_EXP_FLOOR = -37

export function compressorCoefficients(s: CompressorSettings, sampleRate: number): CompressorCoefficients {
  return {
    cRms: Math.exp(-RMS_RATE / sampleRate),
    cAttack: Math.exp(-2.2 / (Math.max(s.attackS, MIN_TIME_S) * sampleRate)),
    cRelease: Math.exp(-2.2 / (Math.max(s.releaseS, MIN_TIME_S) * sampleRate)),
    slope: 1 / s.ratio - 1,
  }
}

/** The linked detector's state (8 bytes in the exe, one detector when linked): mean square and overshoot. */
export interface CompressorState {
  power: number
  env: number
}

export function newCompressorState(): CompressorState {
  return { power: 0, env: 0 }
}

/**
 * compressLinked runs the linked process routine over the frames `from` to `to` (exclusive) of
 * `channels` (equal lengths), in place, and carries the state. The output level is NOT applied
 * here (`applyOutputGain`).
 */
export function compressLinked(
  channels: readonly Float32Array[],
  state: CompressorState,
  k: CompressorCoefficients,
  thresholdDb: number,
  from = 0,
  to = channels[0]?.length ?? 0,
): void {
  const n = channels.length
  if (n === 0) return
  let power = state.power
  let env = state.env
  const { cRms, cAttack, cRelease, slope } = k
  for (let i = from; i < to; i++) {
    let sum = 0
    for (let c = 0; c < n; c++) sum += channels[c][i] * channels[c][i]
    const p = sum / n + POWER_FLOOR
    power = p + (power - p) * cRms
    const over = Math.max(0, 10 * Math.log10(power) - thresholdDb)
    const coef = over - env >= 0 ? cAttack : cRelease
    env = over + (env - over) * coef
    const g = (env * slope) / 20
    const gain = g < GAIN_EXP_FLOOR ? 0 : 10 ** g
    for (let c = 0; c < n; c++) channels[c][i] *= gain
  }
  state.power = power
  state.env = env
}

/** The gain the detector applies at its current state, in dB (0 or negative). */
export function gainReductionDb(state: CompressorState, k: CompressorCoefficients): number {
  return state.env * k.slope
}

/** applyOutputGain multiplies `data` by the output level (linear, from dB). */
export function applyOutputGain(data: Float32Array, outputDb: number): void {
  if (outputDb === 0) return
  const g = 10 ** (outputDb / 20)
  for (let i = 0; i < data.length; i++) data[i] *= g
}

/**
 * compressTrack runs the compressor over whole channels in place, one linked detector for all of
 * them, then the output level: the offline render's master compressor (one call per master bus).
 */
export function compressTrack(channels: readonly Float32Array[], s: CompressorSettings, sampleRate: number): void {
  compressLinked(channels, newCompressorState(), compressorCoefficients(s, sampleRate), s.thresholdDb)
  for (const data of channels) applyOutputGain(data, s.outputDb)
}
