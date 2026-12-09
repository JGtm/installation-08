// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { LIGHT_CONE_VERTEX } from './lightCones3d'
import { coneAngleFade, coneFade, coneKindAt, coneLcColor, detailLevel, readLightCones, type LightConeKindData } from './lightConesModel3d'

describe('lightConesModel3d', () => {
  it('computes near and far camera distance fades including descending near fades', () => {
    // Forge default: near [0.5, 0.1], far [15, 35].
    expect(coneFade(0.05, [0.5, 0.1], [15, 35])).toBe(0)
    expect(coneFade(0.1, [0.5, 0.1], [15, 35])).toBe(0)
    expect(coneFade(0.3, [0.5, 0.1], [15, 35])).toBeCloseTo(0.5, 5)
    expect(coneFade(0.5, [0.5, 0.1], [15, 35])).toBe(1)
    expect(coneFade(10, [0.5, 0.1], [15, 35])).toBe(1)
    expect(coneFade(25, [0.5, 0.1], [15, 35])).toBeCloseTo(0.5, 5)
    expect(coneFade(35, [0.5, 0.1], [15, 35])).toBe(0)
    expect(coneFade(50, [0.5, 0.1], [15, 35])).toBe(0)
    // Equal endpoints fade nothing.
    expect(coneFade(0, [0, 0], [0, 0])).toBe(1)
  })

  it('computes view-angle fade from cutoff to range', () => {
    const rad = (deg: number) => (deg * Math.PI) / 180
    // Light Rays [Static]: range 60 deg, cutoff 35 deg.
    expect(coneAngleFade(rad(30), [rad(60), rad(35)])).toBe(0)
    expect(coneAngleFade(rad(47.5), [rad(60), rad(35)])).toBeCloseTo(0.5, 5)
    expect(coneAngleFade(rad(60), [rad(60), rad(35)])).toBeCloseTo(1, 5)
    expect(coneAngleFade(rad(90), [rad(60), rad(35)])).toBe(1)
    // Tiny range, zero cutoff: always visible.
    expect(coneAngleFade(rad(5), [1.7e-6, 0])).toBe(1)
    expect(coneAngleFade(0, [0, 0])).toBe(1)
  })

  it('matches shader 80482331 detail black/white level curve', () => {
    expect(detailLevel(0.1, 0.2, 0.8)).toBe(0)
    expect(detailLevel(0.5, 0.2, 0.8)).toBeCloseTo(0.7, 5)
    expect(detailLevel(0.8, 0.2, 0.8)).toBeCloseTo(1, 5)
    expect(detailLevel(0.5, 0, 1)).toBeCloseTo(0.5, 5)
  })

  it('evaluates periodic animations on match time', () => {
    const kind: LightConeKindData = {
      licn: 'e023e9a3',
      base: 0,
      baseSRGB: true,
      detail: 1,
      detailSRGB: true,
      baseTransform: [1, 1, 0, 0],
      detailTransform: [1, 2, 0, 0],
      black: 0,
      white: 1,
      depthFade: 0,
      depthFadeInvert: false,
      angleFade: [0.7, 0.35],
      writeLightingIntensity: false,
      manualExposure: false,
      exposureAmount: 1,
      animations: [{
        target: 'detailOffsetV',
        period: 10,
        function: { type: 3, min: 0, max: 1, periodiques: [{ onde: 6, frequence: 1, phase: 0, min: 0, max: 1 }] },
      }],
    }
    expect(coneKindAt(kind, 2.5).detail).toEqual([1, 2, 0, 0.25])
    expect(coneKindAt(kind, 7.5).detail).toEqual([1, 2, 0, 0.75])
  })

  it('reads levelupLightCones extras and drops invalid placements', () => {
    expect(readLightCones(null)).toBeNull()
    const data = readLightCones({
      levelupLightCones: {
        kinds: [{ licn: 'a7b63f8a', base: 2, baseSRGB: true, baseTransform: [1, 1, 0, 0], detailTransform: [1, 1, 0, 0], black: 0, white: 1, angleFade: [1.047, 0.611] },
          { licn: 'b1', base: 3, baseSRGB: false, baseTransform: [1, 1, 0, 0], detailTransform: [1, 1, 0, 0], black: 0, white: 1, angleFade: [0, 0], writeLightingIntensity: true, manualExposure: true, exposureAmount: 0.5 }],
        cones: [
          { kind: 0, position: [-11.8, -36.1, 91.3], direction: [0, 0, -1], color: [0.25, 0.58, 1], intensity: 0.4, size: [3.8, 25], near: [0.5, 0.1], far: [15, 35] },
          { kind: 0, position: [0, 0, 0], direction: [0, 0, -1], color: [1, 1, 1], intensity: 0, size: [2, 4], near: [0, 0], far: [0, 0] },
        ],
      },
    })
    expect(data).not.toBeNull()
    expect(data!.kinds).toHaveLength(2)
    // writeLightingIntensity: absent reads as unset (the cone writes 0 to the meter).
    expect(data!.kinds.map((k) => k.writeLightingIntensity)).toEqual([false, true])
    expect(data!.kinds.map((k) => [k.manualExposure, k.exposureAmount])).toEqual([[false, 1], [true, 0.5]])
    expect(data!.cones).toHaveLength(1)
    expect(data!.cones[0].size).toEqual([3.8, 25])
  })
})

describe('the Forge ray cone as the game draws it (Library forge-light-bag.md aaf54e36)', () => {
  it('fills lcColor with color x intensity and alpha 1, so the default intensity 10 survives', () => {
    expect(coneLcColor({ color: [0.25, 0.5, 1], intensity: 10 })).toEqual([2.5, 5, 10, 1])
    expect(coneLcColor({ color: [1, 1, 1], intensity: 0.4 })).toEqual([0.4, 0.4, 0.4, 1])
  })

  it('places the quad around lcPosition, half a length down the beam, and fades from there', () => {
    expect(LIGHT_CONE_VERTEX).toContain('vec3 center = origin + axis * (0.5 * coneSize.y * unit);')
    expect(LIGHT_CONE_VERTEX).toContain('vec3 toCone = center - cameraPosition;')
    expect(LIGHT_CONE_VERTEX).toContain('vec3 world = center + side * (position.x * coneSize.x * unit) + axis * ((position.y - 0.5) * coneSize.y * unit);')
    // Near fade 0 inside 1 unit, 1 past 5; far fade 1 inside 15, 0 past 35 (the bag's defaults).
    expect(coneFade(0.5, [5, 1], [15, 35])).toBe(0)
    expect(coneFade(10, [5, 1], [15, 35])).toBe(1)
    expect(coneFade(25, [5, 1], [15, 35])).toBeCloseTo(0.5, 6)
    expect(coneFade(40, [5, 1], [15, 35])).toBe(0)
  })
})