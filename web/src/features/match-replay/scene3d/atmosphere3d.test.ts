// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'

import { atmosphereOf, ATMO_PARS, SKY_METER_FRAGMENT, SKY_PATH_WU } from './atmosphere3d'

const extras = (skyOffset?: number) => ({
  levelupSky: {
    atmosphere: {
      rayleighScale: 80, mieScale: 1, sunLightColor: [1, 0.9, 0.8], sunDiskSize: 1.5, aerosolDensity: 10000, cameraHeight: 0,
      scatteringAlpha: 1, falloffMinAlpha: 0.2, falloffStart: 0, falloffEnd: 1, falloffDirection: [0, 0, 1],
    },
    scatteringFog: { brunetonIntensity: 1, depthScale: 120, fakeInscatteringDistance: 500 },
  },
  ...(skyOffset === undefined ? {} : { levelupExposure: { skyOffset } }),
})

describe('atmosphereOf: 01d297dc sky layer fields', () => {
  it('reads the sky layer block and the cfxs sky exposure offset as 2^offset', () => {
    const d = atmosphereOf(extras())!
    expect(d.rayleighScale).toBe(80)
    expect(d.sunLightColor).toEqual([1, 0.9, 0.8])
    expect([d.sunDiskSize, d.aerosolDensity, d.scatteringAlpha, d.falloffMinAlpha, d.falloffEnd]).toEqual([1.5, 10000, 1, 0.2, 1])
    expect(d.skyScaledExposure).toBe(1)
    expect(atmosphereOf(extras(0))!.skyScaledExposure).toBe(1)
    expect(atmosphereOf(extras(-1))!.skyScaledExposure).toBe(0.5)
  })

  it("reads the layer's auto_exposure_scalar (its meter weight), 0 when the export has none", () => {
    expect(atmosphereOf(extras())!.autoExposureScalar).toBe(0)
    const e = extras()
    ;(e.levelupSky.atmosphere as Record<string, unknown>).autoExposureScalar = 4
    expect(atmosphereOf(e)!.autoExposureScalar).toBe(4)
  })

  it('meters the sky layer as 01d297dc target 1: auto_exposure_scalar x Haeberli luminance, alpha 1', () => {
    expect(SKY_METER_FRAGMENT).toContain('atmoSkyMeter * dot(layer.rgb, vec3(0.3086, 0.6094, 0.0820)), 0.0, 0.0, 1.0)')
  })

  it("takes a Forge panel's Sky Rendering scalars over the canvas dwsg (Origin over fo08_wetland)", () => {
    const wetland = {
      levelupSky: {
        atmosphere: { rayleighScale: 35.68, mieScale: 18, rayleighMultTint: [0.216, 0.171, 0.27], rayleighMultTintStrength: 0.5, mieMultTint: [0.723, 0.366, 0.1], mieMultTintStrength: 0.15 },
        scatteringFog: { brunetonIntensity: 1, depthScale: 80 },
      },
    }
    const canvas = atmosphereOf(wetland)!
    expect([canvas.rayleighScale, canvas.mieScale, canvas.rayleighMultTintStrength, canvas.mieMultTintStrength]).toEqual([35.68, 18, 0.5, 0.15])
    expect(canvas.forge).toEqual([])
    const origin = atmosphereOf({
      ...wetland,
      levelupForgeLighting: { skyRendering: { skyIntensity: 22, sunIntensity: 0.43, skyTintIntensity: 0.1, sunTintIntensity: 2.25, skyTint: { index: 70, palette: 2 } } },
    })!
    expect([origin.rayleighScale, origin.mieScale, origin.rayleighMultTintStrength, origin.mieMultTintStrength]).toEqual([22, 0.43, 0.1, 2.25])
    expect(origin.forge).toEqual(['skyIntensity', 'sunIntensity', 'skyTintIntensity', 'sunTintIntensity'])
    // A pick the build did not resolve (no skyTintRgb) keeps the dwsg's tint colors.
    expect(origin.rayleighMultTint).toEqual([0.216, 0.171, 0.27])
    expect(origin.mieMultTint).toEqual([0.723, 0.366, 0.1])
    // A panel value left out (its override bit clear) keeps the dwsg's; a published 0 (bit set,
    // fbits1) is applied, as the game applies it.
    const zero = atmosphereOf({ ...wetland, levelupForgeLighting: { skyRendering: { skyIntensity: 0 } } })!
    expect([zero.rayleighScale, zero.mieScale]).toEqual([0, 18])
    expect(zero.forge).toEqual(['skyIntensity'])
  })

  it("replaces the dwsg tint colors with a Forge panel's real palette picks, never with 0xfe (INFERRED rule)", () => {
    const canvas = {
      levelupSky: {
        atmosphere: { rayleighMultTint: [0.216, 0.171, 0.27], mieMultTint: [0.723, 0.366, 0.1] },
        scatteringFog: { brunetonIntensity: 1, fakeInscatteringColor: [0.9, 0.9, 0.9] },
      },
    }
    const picked = atmosphereOf({
      ...canvas,
      levelupForgeLighting: {
        skyRendering: { skyTint: { index: 66, palette: 2 }, skyTintRgb: [0.5, 0.90625, 1], sunTint: { index: 12, palette: 1 }, sunTintRgb: [0.2, 0.3, 0.4] },
        atmosphericFog: { inscatterTint: { index: 107, palette: 2 }, inscatterTintRgb: [1, 0.75, 0.984375] },
      },
    })!
    expect(picked.rayleighMultTint).toEqual([0.5, 0.90625, 1])
    expect(picked.mieMultTint).toEqual([0.2, 0.3, 0.4])
    expect(picked.fakeInscatteringColor).toEqual([1, 0.75, 0.984375])
    expect(picked.forge).toEqual(['skyTint', 'sunTint', 'inscatterTint'])
    const none = atmosphereOf({
      ...canvas,
      levelupForgeLighting: {
        skyRendering: { skyTint: { index: 0xfe, palette: 2 }, skyTintRgb: [1, 1, 1], sunTint: { index: 0xfe, palette: 1 } },
        atmosphericFog: { inscatterTint: { index: 0xfe, palette: 2 } },
      },
    })!
    expect(none.rayleighMultTint).toEqual([0.216, 0.171, 0.27])
    expect(none.mieMultTint).toEqual([0.723, 0.366, 0.1])
    expect(none.fakeInscatteringColor).toEqual([0.9, 0.9, 0.9])
    expect(none.forge).toEqual([])
  })

  it('carries the sky layer and the depth-zero path in the shared GLSL', () => {
    expect(ATMO_PARS).toContain('vec4 atmoSkyLayerOf(vec3 cam, vec3 dir)')
    expect(ATMO_PARS).toContain('9.549297e-8')
    expect(SKY_PATH_WU).toBeGreaterThan(1e6)
  })
})
