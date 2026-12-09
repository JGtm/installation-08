// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { falloffGain, type SoundFalloff } from './soundSpatial'
import {
  AK_CURVE,
  attenuationVolumeGain,
  curveShape,
  dbCurveGain,
  evalWwiseCurve,
  filterCutoffHz,
  WEB_AUDIO_BUTTERWORTH_Q_DB,
} from './wwiseMath'

describe('filterCutoffHz — the exe value-to-cutoff map (0x141a1eaf0)', () => {
  // The Library's table (wwise-runtime-math.md section 1), LPF value -> Hz.
  const LPF: Array<[number, number]> = [
    [10, 15667], [20, 11333], [30, 7000], [40, 2957], [50, 1249], [60, 528], [70, 223], [80, 94.1], [90, 39.8], [100, 16.8],
  ]
  it.each(LPF)('LPF %d is %d Hz', (v, hz) => {
    expect(Math.abs(filterCutoffHz('lowpass', v)! - hz) / hz).toBeLessThan(0.002)
  })
  // HPF 0 (= LPF map at 100) is bypassed, so the HPF rows stop at LPF 90.
  it.each(LPF.filter(([v]) => v < 100))('HPF at 100 - %d is the LPF map there', (v, hz) => {
    expect(Math.abs(filterCutoffHz('highpass', 100 - v)! - hz) / hz).toBeLessThan(0.002)
  })
  it('HPF 10 is 39.8 Hz', () => {
    expect(filterCutoffHz('highpass', 10)!).toBeCloseTo(39.8, 1)
  })
  it('bypasses at and under 0.1 (LPF 0 = 20000 Hz is no filter at all)', () => {
    expect(filterCutoffHz('lowpass', 0)).toBeNull()
    expect(filterCutoffHz('highpass', 0.1)).toBeNull()
    expect(filterCutoffHz('lowpass', 0.11)).not.toBeNull()
  })
  it('gives Web Audio the Butterworth Q in dB (lowpass/highpass read Q in dB)', () => {
    expect(10 ** (WEB_AUDIO_BUTTERWORTH_Q_DB / 20)).toBeCloseTo(Math.SQRT1_2, 9)
  })
})

const db = (g: number) => 20 * Math.log10(g)

describe('dbCurveGain — scaling 2 as the exe reads it (0x1419b1440)', () => {
  it('reads the negative branch as 20 log10(1 + y)', () => {
    expect(db(dbCurveGain(-0.1087))).toBeCloseTo(-1.0, 2)
    expect(db(dbCurveGain(-0.7))).toBeCloseTo(-10.46, 2)
    expect(dbCurveGain(0)).toBe(1)
  })
  it('reads the positive branch as -20 log10(1 - y): the +0.1087 trim is +1.000 dB', () => {
    expect(db(dbCurveGain(0.1087))).toBeCloseTo(1.0, 3)
  })
  it('is silent at and under -1', () => {
    expect(dbCurveGain(-1)).toBe(0)
    expect(dbCurveGain(-2)).toBe(0)
  })
})

describe('curveShape — the exe evaluator 0x1419553a0 (wwise-runtime-math.md section 6)', () => {
  const ALL = Object.values(AK_CURVE).filter((k) => k !== AK_CURVE.Constant)
  it.each(ALL)('shape %d runs from 0 at t = 0 to 1 at t = 1', (k) => {
    expect(curveShape(k, 0)).toBeCloseTo(0, 12)
    expect(curveShape(k, 1)).toBeCloseTo(1, 12)
  })
  it('Log1 is (3t - t^2) / 2, Exp1 (t + t^2) / 2', () => {
    expect(curveShape(AK_CURVE.Log1, 0.5)).toBeCloseTo(0.625, 12)
    expect(curveShape(AK_CURVE.Exp1, 0.5)).toBeCloseTo(0.375, 12)
  })
  it('InvSCurve is sin(pi t) / 2 up to the middle, mirrored above', () => {
    expect(curveShape(AK_CURVE.InvSCurve, 0.25)).toBeCloseTo(Math.SQRT1_2 / 2, 12)
    expect(curveShape(AK_CURVE.InvSCurve, 0.5)).toBeCloseTo(0.5, 12)
    expect(curveShape(AK_CURVE.InvSCurve, 0.75)).toBeCloseTo(1 - Math.SQRT1_2 / 2, 12)
  })
  it('Constant holds the left point', () => {
    expect(curveShape(AK_CURVE.Constant, 0.7)).toBe(0)
  })
})

describe('evalWwiseCurve — stored domain, the end values hold', () => {
  const C = [[1, -0.5, AK_CURVE.Linear], [3, 0, AK_CURVE.Linear]] as const
  it('holds the first value below and the last value past the points (no cutoff)', () => {
    expect(evalWwiseCurve(C, -10)).toBe(-0.5)
    expect(evalWwiseCurve(C, 1e9)).toBe(0)
    expect(evalWwiseCurve(C, 2)).toBeCloseTo(-0.25, 12)
  })
})

describe('attenuationVolumeGain — the loader 0x1419e3618-0x1419e3653', () => {
  it('scaling 2 holds linear gain 1 + y, scaling 0 is dB', () => {
    expect(attenuationVolumeGain(-0.44, 2)).toBeCloseTo(0.56, 12)
    expect(attenuationVolumeGain(0.25, 2)).toBeCloseTo(1.25, 12)
    expect(attenuationVolumeGain(-1, 2)).toBe(0)
    expect(attenuationVolumeGain(-6, 0)).toBeCloseTo(0.501187, 6)
  })
})

describe('the game\'s attenuation curves read through falloffGain (section 6 worked cases)', () => {
  // 322c268f, slot 31's far tail (node 0c7629b2), dry: 0 to 2.51 (libtool rounds the x to two
  // decimals), then Log1 to -1 at 20.
  const SLOT31: SoundFalloff = [[0, 0, 9], [2.51, 0, 2], [20, -1, 4]]
  it('322c268f: about -19.0 dB at 16.7 units and -23.4 at 17.9', () => {
    expect(Math.abs(db(falloffGain(SLOT31, 16.7)) - -19.0)).toBeLessThan(0.1)
    expect(Math.abs(db(falloffGain(SLOT31, 17.9)) - -23.4)).toBeLessThan(0.1)
  })
  // 16f83323, the near frag (node 031b138b), dry, as events.json exports it.
  const NEAR_FRAG: SoundFalloff = [[0, -1, 9], [2.452388, -1, 6], [3.785719, 0, 6], [10.01285, -0.355599, 4], [12.01749, -0.58799, 4], [15, -1, 4]]
  it('16f83323: about -0.4 dB at 5 units', () => {
    expect(Math.abs(db(falloffGain(NEAR_FRAG, 5)) - -0.37)).toBeLessThan(0.02)
  })
  // 0eb8be62, the Bandit's third-person layer under node 0a1bfc9a, as footsteps.json exports it.
  const BANDIT_FAR: SoundFalloff = [[0, -1, 9], [16.7759, -1, 6], [23, -0.645187, 2], [90, -1, 4]]
  it('0eb8be62: silent from 0 to 16.78 units', () => {
    for (const d of [0, 1, 5, 10, 16.7]) expect(falloffGain(BANDIT_FAR, d)).toBe(0)
    expect(falloffGain(BANDIT_FAR, 23)).toBeCloseTo(0.354813, 6)
  })
})