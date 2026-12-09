// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import { DWS_GRADE_GLSL, DWS_GRADE_NEUTRAL, dwsGradeConstants, dwsGradeLinear, dwsGradeOf, dwsLutCoord, pqEncode, readDwsGrade, type DwsGradeFields } from './colorGrade3d'

// As stored (`libtool look e5149def` / `c4e7ef16`); effective values: Library look-audit-exposure.md Q3.
const STREETS: DwsGradeFields = {
  weight: 1, exposure: 0, saturation: 0.95, contrast: 1.04, contrastMidpoint: 0.5,
  lift: [0, 0, 0], liftLuma: 0, gamma: [0, 0.04, 0.04], gammaLuma: 1, gain: [-0.02, 0, 0], gainLuma: 1,
}
const RECHARGE: DwsGradeFields = {
  weight: 0.6, exposure: 0, saturation: 0.9, contrast: 1.7, contrastMidpoint: 0.7,
  lift: [0, 0, 0], liftLuma: 0, gamma: [1.05, 1.14, 1.08], gammaLuma: 1, gain: [1, 1.06, 1.1], gainLuma: 1,
}

const close = (got: readonly number[], want: readonly number[], digits = 4) => got.forEach((g, i) => expect(g).toBeCloseTo(want[i], digits))

describe('colorGrade3d', () => {
  it('fills Streets as the doc Q3 table', () => {
    const k = dwsGradeConstants(STREETS)
    expect(k.weight).toBe(1)
    expect(k.twoToExposure).toBe(1)
    expect(k.saturation).toBe(0.95)
    expect(k.contrast).toBe(1.04)
    expect(k.contrastMidpoint).toBeCloseTo(Math.log(0.5001), 12)
    close(k.lift, [0, 0, 0])
    close(k.oneOverGamma, [1.0274, 0.9868, 0.9868])
    close(k.gain, [0.9867, 1.0067, 1.0067])
  })

  it('fills Recharge as the doc Q3 table', () => {
    const k = dwsGradeConstants(RECHARGE)
    expect(k.weight).toBe(0.6)
    close(k.oneOverGamma, [1.0417, 0.9524, 1.0101])
    close(k.gain, [0.9467, 1.0067, 1.0467])
    expect(k.contrastMidpoint).toBeCloseTo(Math.log(0.7001), 12)
  })

  it('adds the brightness setting to the gamma, and stores FLT_MAX for a zero denominator', () => {
    const k = dwsGradeConstants({ ...STREETS, gamma: [0, 0, 0], gammaLuma: 0 })
    expect(k.oneOverGamma[0]).toBeCloseTo(3.4028234663852886e38, -30)
    const b = dwsGradeConstants(RECHARGE, 0.1)
    expect(b.oneOverGamma[0]).toBeCloseTo(1 / 1.06, 10)
  })

  it('grades in the game order: exposure, saturation, contrast, lift, gain, gamma', () => {
    const k = dwsGradeConstants({ ...RECHARGE, exposure: 1, lift: [0.1, 0.2, 0.3], liftLuma: 0.05 })
    const rgb: [number, number, number] = [0.3, 0.5, 0.8]
    const e = rgb.map((c) => c * 2)
    const w = 0.25 * e[0] + 0.5 * e[1] + 0.25 * e[2]
    const want = e.map((c, i) => {
      const s = w + 0.9 * (c - w)
      const m = 0.7 + 1e-4
      const x = m * Math.pow((s + 1e-5) / m, 1.7) // M (x / M)^c
      return Math.pow((k.lift[i] + (1 - k.lift[i]) * x) * k.gain[i], k.oneOverGamma[i])
    })
    close(dwsGradeLinear(rgb, k), want, 10)
  })

  it('lerps the PQ code by Weight; neutral leaves the coordinate as it was', () => {
    const z = 200e-4
    const rgb: [number, number, number] = [0.2, 0.6, 1.4]
    const pre = rgb.map((c) => pqEncode(c * z))
    close(dwsLutCoord(rgb, DWS_GRADE_NEUTRAL, z), pre, 12)
    const k = dwsGradeConstants(RECHARGE)
    const post = dwsGradeLinear(rgb, k).map((c) => Math.min(pqEncode(c * z), 1))
    close(dwsLutCoord(rgb, k, z), pre.map((p, i) => p + 0.6 * (post[i] - p)), 12)
  })

  it('reads the export, and refuses an incomplete one', () => {
    const extras = { levelupSky: { cameraFx: { grade: { ...STREETS } } } }
    expect(readDwsGrade(extras)).toEqual(STREETS)
    close(dwsGradeOf(extras)!.gain, [0.9867, 1.0067, 1.0067])
    expect(readDwsGrade({ levelupSky: { cameraFx: {} } })).toBeNull()
    expect(readDwsGrade({ levelupSky: { cameraFx: { grade: { ...STREETS, gain: [1, 1] } } } })).toBeNull()
  })

  it('declares every uniform the TS twin sets', () => {
    for (const name of ['uDwsWeight', 'uDwsTwoToExposure', 'uDwsSaturation', 'uDwsContrast', 'uDwsContrastMidpoint', 'uDwsLift', 'uDwsOneOverGamma', 'uDwsGain']) {
      expect(DWS_GRADE_GLSL).toContain(`uniform ${name.startsWith('uDwsLift') || name.startsWith('uDwsOneOver') || name.startsWith('uDwsGain') ? 'vec3' : 'float'} ${name};`)
    }
  })
})
