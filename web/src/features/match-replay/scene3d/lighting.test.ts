// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { emissionLevel, farthestCorner, guardMaterial, hazeAirScale, hazeDensity, hazeKeep, hazeScatter, hazeSkyVisibility, levelFogColor, levelFogOf, levelHaze, type LevelFog, naturalSpan, sunLightColor } from './lighting'
import { type BakedAtlas, type BakedRegion, packAtlas } from './bakedLight'
import { LEVEL_FOG_UNIFORMS, levelAcesExposure, Lighting, withoutHaze } from './lighting'
import { fogDensityScale, HAZE_NOISE_MEAN, hazeAmbientScale, hazeCoverage, marchedFogDensityScale, terrainFogAt, terrainFogFactor, terrainHeightsOf } from './lighting'
import { bakedSunOf, selectSun } from './probes3d'
import { BakedLight } from './bakedLightShader'

it('normalizes level exposure to the Recharge calibration', () => {
  expect(levelAcesExposure(1)).toBe(1.15)
  expect(levelAcesExposure(0)).toBe(1.15 / 2)
  expect(levelAcesExposure(null)).toBe(1.15)
})

describe('sunLightColor', () => {
  const tint = new THREE.Color(0xfff4e5)
  it('keeps SUN_TINT without a game color', () => {
    expect(sunLightColor(null).equals(tint)).toBe(true)
    expect(sunLightColor([0, 0, 0]).equals(tint)).toBe(true)
  })
  it('takes the game sun color as it is, luminance included (Breaker)', () => {
    const breaker = sunLightColor([0.975, 0.533, 0.264])
    expect([breaker.r, breaker.g, breaker.b]).toEqual([0.975, 0.533, 0.264])
  })
})

describe('hazeDensity', () => {
  it('keeps the native haze when the layer stays inside the play area', () => {
    expect(hazeDensity(60, 60)).toBe(0.02)
    expect(hazeDensity(60, 40)).toBe(0.02)
    expect(hazeDensity(0, 400)).toBe(0.02)
  })
  it('thins the haze so a farther layer edge takes the haze the play area edge took', () => {
    // Origin: the play area reaches about 60 u, its Forge backdrop about 570 u.
    const d = hazeDensity(60, 570)
    const haze = (density: number, u: number) => 1 - Math.exp(-((density * u) ** 2))
    expect(haze(d, 570)).toBeCloseTo(haze(0.02, 60), 6)
    expect(haze(0.02, 100)).toBeGreaterThan(0.98)
    expect(haze(d, 100)).toBeLessThan(0.1)
  })
  it('measures a world from the play area center', () => {
    const box = new THREE.Box3(new THREE.Vector3(-3, -1, -4), new THREE.Vector3(1, 2, 2))
    expect(farthestCorner(box, new THREE.Vector3())).toBeCloseTo(Math.hypot(3, 2, 4), 6)
    expect(farthestCorner(new THREE.Box3(), new THREE.Vector3())).toBe(0)
  })
})

describe('hazeCoverage — the haze noise mean under each level remap (decoder, fog-noise.md)', () => {
  it("matches the decoder's per-map table", () => {
    expect(hazeCoverage({ inMin: 0.54, inMax: 0.55, outMin: 0, outMax: 1 })).toBeCloseTo(0.4358, 2) // Breaker
    expect(hazeCoverage({ inMin: 0.4, inMax: 0.6, outMin: 0.8, outMax: 1 })).toBeCloseTo(0.8962, 2) // Recharge
    expect(hazeCoverage({ inMin: 0.45, inMax: 0.55, outMin: 0.9, outMax: 1 })).toBeCloseTo(0.9279, 2) // fo09
    expect(hazeCoverage({ inMin: 0.4, inMax: 0.9, outMin: 0, outMax: 1 })).toBeCloseTo(0.2871, 2) // wetland
  })

  it('a reversed output range (sgh_streets 0.34..1 -> 1..0) stays in [0, 1]', () => {
    const c = hazeCoverage({ inMin: 0.34, inMax: 1, outMin: 1, outMax: 0 })
    expect(c).toBeGreaterThan(0)
    expect(c).toBeLessThan(1)
  })

  it('levelFogOf carries it from the extras, and the Recharge mean without a remap', () => {
    const extras = (noiseRemap?: unknown) => ({ levelupFog: { enabled: true, color1: [1, 1, 1], density: 0.01, nearRange: 0, farRange: 100, noiseRemap } })
    expect(levelFogOf(extras({ inMin: 0.54, inMax: 0.55, outMin: 0, outMax: 1 }))?.coverage).toBeCloseTo(0.4358, 3)
    expect(levelFogOf(extras())?.coverage).toBe(HAZE_NOISE_MEAN)
    expect(levelFogOf(extras({ inMin: 0, inMax: 0, outMin: 0, outMax: 0 }))?.coverage).toBe(HAZE_NOISE_MEAN)
  })
})

describe('terrainFogFactor — the game terrain density factor (decoder, the fill at 0x1406596d4)', () => {
  const extras = (terrainFog?: unknown) => ({ levelupFog: { enabled: true, color1: [1, 1, 1], density: 0.06, nearRange: 0, farRange: 100, terrainFog } })

  it("takes the factor's high end on a gated map (Breaker: low 0.06, high 0.022, max height 4.5, exponent 3)", () => {
    const breaker = { on: true, low: 0.06, high: 0.022, maxHeight: 4.5, exponent: 3 }
    expect(terrainFogFactor(breaker)).toBe(0.022)
    const fog = levelFogOf(extras(breaker)) as LevelFog
    expect(fog.terrain).toBe(0.022)
    expect(fogDensityScale(fog)).toBeCloseTo(0.9 * 0.022)
  })

  it('is 1 when the gate fails (flag off, as Recharge, or no max height) or the export predates it', () => {
    expect(terrainFogFactor({ on: false, low: 0.06, high: 0.022, maxHeight: 4.5, exponent: 3 })).toBe(1)
    expect(terrainFogFactor({ on: true, low: 0.06, high: 0.022, maxHeight: 0, exponent: 3 })).toBe(1)
    expect(terrainFogFactor(undefined)).toBe(1)
    expect(levelFogOf(extras())?.terrain).toBeUndefined()
  })
})

describe('hazeAmbientScale — the fog fill copies I x ambient, added 1:1 to the scattered light (decoder, 0x1406597cf)', () => {
  it('is the ambient in the probe term unit, never negative', () => {
    expect(hazeAmbientScale(Math.PI, 0.25)).toBeCloseTo(0.25)
    expect(hazeAmbientScale(2 * Math.PI, 0.25)).toBeCloseTo(0.5)
    expect(hazeAmbientScale(Math.PI, -1)).toBe(0)
  })
  it('levelFogOf carries a positive ambientIntensity and leaves it out at 0 or missing', () => {
    const extras = (ambientIntensity?: unknown) => ({ levelupFog: { enabled: true, color1: [1, 1, 1], density: 0.02, nearRange: 0, farRange: 40, ambientIntensity } })
    expect(levelFogOf(extras(0.3))?.ambientIntensity).toBe(0.3)
    expect(levelFogOf(extras(0))?.ambientIntensity).toBeUndefined()
    expect(levelFogOf(extras())?.ambientIntensity).toBeUndefined()
  })
})

describe('terrainFogAt — the fog injection over the terrain grid (decoder, 262d576b_compute.txt:673-811)', () => {
  const breaker = { on: true, low: 0.06, high: 0.022, maxHeight: 4.5, exponent: 3 }
  // A 3x2 grid from (10, 20), step 2: row 0 at height 5, row 1 at height 7; values as u16 over base 0, amplitude 10.
  const u16 = (h: number) => Math.round((h / 10) * 65535)
  const raw = [5, 5, 5, 7, 7, 7].map(u16)
  const values = btoa(String.fromCharCode(...raw.flatMap((v) => [v & 0xff, v >> 8])))
  const heights = { origin: [10, 20], step: [2, 2], width: 3, height: 2, base: 0, amplitude: 10, values }
  const m = terrainHeightsOf(heights)!

  it('decodes the grid from the extras', () => {
    expect(m.width).toBe(3)
    expect(m.heights[0]).toBeCloseTo(5, 3)
    expect(m.heights[5]).toBeCloseTo(7, 3)
    expect(terrainHeightsOf({ ...heights, width: 4 })).toBeNull()
  })

  it('is low at the surface, falls to high at maxH, 1 below the surface, high off the grid', () => {
    expect(terrainFogAt(breaker, m, 12, 20, 5.0001)).toBeCloseTo(0.06, 4)
    expect(terrainFogAt(breaker, m, 12, 20, 5 + 4.5)).toBeCloseTo(0.022, 6)
    expect(terrainFogAt(breaker, m, 12, 20, 5 + 1.7)).toBeCloseTo(0.022 + 0.038 * Math.pow(2.8 / 4.5, 3), 4)
    expect(terrainFogAt(breaker, m, 12, 20, 4)).toBe(1)
    expect(terrainFogAt(breaker, m, 9, 20, 5)).toBe(0.022)
    // bilinear: halfway between the rows the surface is at 6.
    expect(terrainFogAt(breaker, m, 11, 21, 5.5)).toBe(1)
  })

  it('treats a terrain height at or below 0 as no terrain (high)', () => {
    const flat = terrainHeightsOf({ ...heights, base: -1, amplitude: 0 })!
    expect(terrainFogAt(breaker, flat, 12, 20, 3)).toBe(0.022)
  })

  it('levelFogOf carries the grid on a gated map; the march leaves the factor to the samples', () => {
    const fog = levelFogOf({ levelupFog: { enabled: true, color1: [1, 1, 1], density: 0.06, nearRange: 0, farRange: 100, terrainFog: { ...breaker, heights } } }) as LevelFog
    expect(fog.terrainHeights?.width).toBe(3)
    expect(fog.terrainFog).toEqual(breaker)
    expect(fogDensityScale(fog)).toBeCloseTo(0.9 * 0.022)
    expect(marchedFogDensityScale(fog)).toBeCloseTo(0.9)
    const off = levelFogOf({ levelupFog: { enabled: true, color1: [1, 1, 1], density: 0.06, nearRange: 0, farRange: 100, terrainFog: { ...breaker, maxHeight: 0, heights } } }) as LevelFog
    expect(off.terrainHeights).toBeUndefined()
    expect(marchedFogDensityScale(off)).toBeCloseTo(0.9)
  })
})

describe('levelFogOf', () => {
  const fog = { enabled: true, color1: [1, 1, 1], color2: [0.1, 0.2, 0.3], density: 0.02, nearRange: 0, farRange: 40, indirectIntensity: 2, lightIntensity: 0.5, fogg: 0x6de4be75, dwsg: 0xc4e7ef16, dwsgOverride: true }
  it('reads the level’s own fog from the scene extras', () => {
    expect(levelFogOf({ levelupFog: fog })).toEqual({ tint: [1, 1, 1], density: 0.02, near: 0, far: 40, indirectIntensity: 2, lightIntensity: 0.5, coverage: HAZE_NOISE_MEAN })
    expect(levelFogOf({ levelupFog: { ...fog, color1: [0.0742, 0.0742, 0.0742], density: 0.01 } })).toEqual({ tint: [0.0742, 0.0742, 0.0742], density: 0.01, near: 0, far: 40, indirectIntensity: 2, lightIntensity: 0.5, coverage: HAZE_NOISE_MEAN })
  })
  it('reads the exported scattering colors and distance ramps', () => {
    const naturalRamp = { near: 5, far: 50, from: 0, to: 1 }
    const localRamp = { near: 1.5, far: 12, from: 0.05, to: 1 }
    expect(levelFogOf({ levelupFog: { ...fog, colorA: [0.1, 0.1, 0.1], colorB: [0.7, 0.7, 0.7], naturalRamp, localRamp, inScatterScale: 0.25 } })).toMatchObject({ colorA: [0.1, 0.1, 0.1], colorB: [0.7, 0.7, 0.7], naturalRamp, localRamp })
    // dwsg +0x40 is the temporal reprojection weight, not an in-scatter scale (Library breaker-volumetric.md): not read.
    expect(levelFogOf({ levelupFog: { ...fog, inScatterScale: 0.25 } })).not.toHaveProperty('inScatterScale')
  })
  it('reads a valid near fade and ignores a missing or zero range', () => {
    expect(levelFogOf({ levelupFog: { ...fog, fadeStart: 0.3, fadeRange: 0.2 } })?.nearFade).toEqual([0.3, 0.2])
    expect(levelFogOf({ levelupFog: { ...fog, fadeStart: 0, fadeRange: 0 } })?.nearFade).toBeUndefined()
  })
  it('defaults the indirect and light multipliers to 1 when the extras carry none', () => {
    const { indirectIntensity, lightIntensity, ...rest } = fog
    expect(levelFogOf({ levelupFog: rest })).toEqual({ tint: [1, 1, 1], density: 0.02, near: 0, far: 40, indirectIntensity: 1, lightIntensity: 1, coverage: HAZE_NOISE_MEAN })
  })
  it('carries the sun multiplier when the extras carry it, drops it when absent or not a number', () => {
    expect(levelFogOf({ levelupFog: { ...fog, sunIntensity: 0.18 } })).toEqual({ tint: [1, 1, 1], density: 0.02, near: 0, far: 40, indirectIntensity: 2, lightIntensity: 0.5, coverage: HAZE_NOISE_MEAN, sunIntensity: 0.18 })
    expect(levelFogOf({ levelupFog: fog })!.sunIntensity).toBeUndefined()
    expect(levelFogOf({ levelupFog: { ...fog, sunIntensity: '0.18' } })!.sunIntensity).toBeUndefined()
  })
  it('comes out null when the level has no fog, its fog is off, or a value is not a number', () => {
    expect(levelFogOf(null)).toBeNull()
    expect(levelFogOf({})).toBeNull()
    expect(levelFogOf({ levelupFog: {} })).toBeNull()
    expect(levelFogOf({ levelupFog: { ...fog, enabled: false } })).toBeNull()
    expect(levelFogOf({ levelupFog: { ...fog, density: 0 } })).toBeNull()
    expect(levelFogOf({ levelupFog: { ...fog, density: '0.02' } })).toBeNull()
    expect(levelFogOf({ levelupFog: { ...fog, color1: [1, 1] } })).toBeNull()
    expect(levelFogOf({ levelupFog: { ...fog, nearRange: 40, farRange: 40 } })).toBeNull()
  })
})

describe('levelFogColor', () => {
  it('is color1 x the mean hemisphere radiance x the level’s indirect intensity', () => {
    // Recharge’s own fog: color1 white, indirectIntensity 2; the view’s hemisphere, linear.
    const sky = [0xdf / 255, 0xe8 / 255, 0xf0 / 255] as [number, number, number]
    const ground = [0x3a / 255, 0x35 / 255, 0x30 / 255] as [number, number, number]
    const c = levelFogColor([1, 1, 1], sky, ground, 0.25, 2)
    for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo((sky[i] + ground[i]) * 0.25, 6)
    expect(levelFogColor([0.5, 0.5, 0.5], sky, ground, 0.25, 2)).toEqual(c.map((v) => v / 2))
  })
  it('stays black on a black sky and ground, and follows the multipliers', () => {
    expect(levelFogColor([1, 1, 1], [0, 0, 0], [0, 0, 0], 0.25, 2)).toEqual([0, 0, 0])
    expect(levelFogColor([1, 1, 1], [1, 1, 1], [0, 0, 0], 2, 3)[0]).toBe(3)
  })
})

describe('hazeAirScale', () => {
  it('is bakedIntensity / pi x indirect, with no footage factor on the haze light', () => {
    // Recharge in game units: bakedIntensity pi, indirect 2: the probe mean x 2.
    // The game's fill divides the raw indirect intensity by pi (fogIndirect, 0x1406597aa).
    expect(hazeAirScale(Math.PI, 2)).toBeCloseTo(2 / Math.PI, 9)
    expect(hazeAirScale(0, 2)).toBe(0)
  })
})

describe('hazeSkyVisibility (Library indirect-scale.md Round 4, the region edge and same-priority blend)', () => {
  // Two single-probe regions enclosing the origin at full weight, each reading its sky visibility
  // from the irradiance atlas (the texel's alpha minus 1: `read(data[base * 4 + 3]) - 1`).
  const region = (priority: number, base: number): BakedRegion => ({
    min: new THREE.Vector3(-1, -1, -1),
    max: new THREE.Vector3(1, 1, 1),
    count: new THREE.Vector3(1, 1, 1),
    priority,
    blend: new THREE.Vector2(0.5, 0.5),
    base,
  })
  const atlas = (visA: number, visB: number): BakedAtlas =>
    ({ irradiance: new THREE.DataTexture(new Float32Array([0, 0, 0, 1 + visA, 0, 0, 0, 1 + visB]), 2, 1, THREE.RGBAFormat, THREE.FloatType), columns: 1, activeCount: 2, total: 2, skyVis: true, means: 0 } as unknown as BakedAtlas)
  const origin = new THREE.Vector3(0, 0, 0)

  // 0.25/0.75: exact in the atlas's float32 storage, so the expectation stays exact.
  it('averages two same-priority regions at full weight', () => {
    expect(hazeSkyVisibility([region(10, 0), region(10, 1)], atlas(0.25, 0.75), origin)).toBeCloseTo(0.5, 12)
  })

  it('lets a higher-priority region at full weight hide the lower one', () => {
    expect(hazeSkyVisibility([region(20, 0), region(10, 1)], atlas(0.25, 0.75), origin)).toBeCloseTo(0.25, 12)
  })
})

describe('hazeKeep', () => {
  it('keeps 45 percent of Recharge’s surface color at 40 units', () => {
    expect(hazeKeep(0.02, 0, 40, 40)).toBeCloseTo(0.449329, 6)
  })
  it('grafts radial view distance onto a standard material', () => {
    const material = new THREE.MeshStandardMaterial()
    guardMaterial(material)
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }
    material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.vertexShader).toContain('vLevelFogPosition = mvPosition.xyz')
    expect(shader.fragmentShader).toContain('float levelFogK = levelFogDist / levelFogZ;')
    expect(shader.fragmentShader).not.toContain('levelFogT > 0.0 ?')
    expect(shader.fragmentShader).not.toContain('0.1 * (levelFogFar - levelFogNear)')
    expect(shader.fragmentShader).toContain('mix(levelFogColorA, levelFogColorB, levelFogT)')
    expect(shader.fragmentShader).toContain('cameraPosition + rayWorld * ((levelFogA + 0.5 * levelFogPath) / levelFogDist)')
    expect(shader.fragmentShader).toContain('float uncovered = levelFogAir(samplePosition, air, skyVis);')
    expect(shader.fragmentShader).toContain('air += levelFogSkyAir * levelFogSkyOn * skyVis;')
    expect(shader.fragmentShader).toContain('air * levelFogProbeTint * levelFogProbeScale + uncovered * levelFogSkyColor')
    expect(shader.fragmentShader).not.toContain('levelFogProbe(')
    expect(shader.fragmentShader).toContain('vec3 fogLight = levelFogColor + vec3(levelFogAmbient);')
    expect(shader.fragmentShader.indexOf('gl_FragColor.rgb = gl_FragColor.rgb * levelFogKept + scatter * levelFogScatter')).toBeLessThan(shader.fragmentShader.indexOf('#include <tonemapping_fragment>'))
    expect(shader.fragmentShader.indexOf('float fogFactor')).toBeGreaterThan(shader.fragmentShader.indexOf('#include <colorspace_fragment>'))
  })
  it('keeps the whole color before near and caps it past far', () => {
    expect(hazeKeep(0.02, 2, 42, 1)).toBe(1)
    expect(hazeKeep(0.02, 2, 42, 400)).toBeCloseTo(Math.exp(-0.02 * 40), 12)
  })
  it('uses Beer-Lambert without a fabricated near fade', () => {
    expect(hazeKeep(0.02, 2, 42, 12)).toBeCloseTo(Math.exp(-0.02 * 10), 12)
    expect(hazeKeep(0.02, 0, 40, 2)).toBeCloseTo(Math.exp(-0.04), 12)
    expect(hazeKeep(0.02, 0, 40, 8, [0.3, 0.2])).toBeCloseTo(1 - (1 - Math.exp(-0.16)) * 0.5, 12)
    expect(hazeKeep(0.02, 0, 40, 0)).toBe(1)
    expect(hazeKeep(0.02, 0, 40, 4)).toBeCloseTo(Math.exp(-0.08), 12)
    expect(1 - hazeKeep(0.02, 0, 40, 10)).toBeCloseTo(0.181269, 6)
    expect(1 - hazeKeep(0.02, 0, 40, 40)).toBeCloseTo(0.550671, 6)
  })
})

describe('hazeScatter', () => {
  const recharge = { near: 5, far: 50, from: 0, to: 1 }
  // Midpoint-rule reference: the natural term injected where the ramp is above 0, never scaled by it.
  const numeric = (sigma: number, near: number, far: number, distance: number, ramp: { near: number; far: number; from: number; to: number }) => {
    const b = near + Math.min(Math.max(distance - near, 0), far - near), n = 20000, dt = (b - near) / n
    let s = 0
    for (let i = 0; i < n; i++) {
      const t = near + (i + 0.5) * dt
      const r = ramp.from + (ramp.to - ramp.from) * Math.min(1, Math.max(0, (t - ramp.near) / (ramp.far - ramp.near)))
      if (r > 0) s += sigma * Math.exp(-sigma * (t - near)) * dt
    }
    return s
  }
  it('is the old blend, 1 - transmittance, without a ramp', () => {
    expect(hazeScatter(0.02, 0, 40, 10)).toBeCloseTo(0.181269, 6)
    expect(hazeScatter(0.02, 0, 40, 400)).toBeCloseTo(1 - Math.exp(-0.8), 12)
    expect(hazeScatter(0.02, 2, 42, 1)).toBe(0)
  })
  it('skips Recharge’s first 5 u, where its natural ramp is 0, and nothing else', () => {
    expect(naturalSpan(recharge)).toEqual([5, Infinity])
    expect(hazeScatter(0.02, 0, 40, 5, recharge)).toBe(0)
    for (const d of [7, 10, 20, 40, 400]) expect(hazeScatter(0.02, 0, 40, d, recharge)).toBeCloseTo(numeric(0.02, 0, 40, d, recharge), 4)
    expect(hazeScatter(0.02, 0, 40, 10, recharge)).toBeCloseTo(Math.exp(-0.1) - Math.exp(-0.2), 12)
  })
  it('handles a ramp that ends at 0, one never above 0, and the near fade', () => {
    expect(naturalSpan({ near: 0, far: 10, from: 1, to: -1 })).toEqual([5, 5].map((v, i) => (i ? v : 0)))
    expect(hazeScatter(0.05, 0, 30, 20, { near: 0, far: 10, from: 1, to: -1 })).toBeCloseTo(1 - Math.exp(-0.25), 12)
    expect(hazeScatter(0.05, 0, 30, 20, { near: 0, far: 10, from: 0, to: 0 })).toBe(0)
    expect(hazeScatter(0.02, 0, 40, 2, recharge, [0.1, 0.1])).toBe(0)
    expect(hazeScatter(0.02, 0, 40, 30, { near: 0, far: 1, from: 1, to: 1 }, [0.8, 0.1])).toBeCloseTo((1 - Math.exp(-0.6)) * 0.5, 12)
  })
  it('is what the level fog graft draws', () => {
    const material = new THREE.MeshStandardMaterial()
    guardMaterial(material)
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }
    material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('float levelFogRampScatter(float sigma, float a, float b, vec4 ramp)')
    expect(shader.fragmentShader).toContain('gl_FragColor.rgb * levelFogKept + scatter * levelFogScatter')
  })
})

describe('levelHaze', () => {
  const fog: LevelFog = { tint: [0.5, 0.6, 0.7], density: 0.01, near: 0, far: 60, indirectIntensity: 1, lightIntensity: 1 }
  it('takes the level’s tint and density while the setting is on and the level has a fog', () => {
    expect(levelHaze(fog, true, 1)).toEqual({ tint: [0.5, 0.6, 0.7], density: 0.01 })
  })
  it('keeps the level density when a distant layer thins the fallback haze', () => {
    const v = levelHaze(fog, true, 60 / 570)
    expect(v.density).toBe(0.01)
  })
  it('keeps the constant haze when the setting is off or the level has no fog', () => {
    const off = levelHaze(fog, false, 1)
    const missing = levelHaze(null, true, 1)
    expect(off).toEqual(missing)
    expect(off.density).toBe(0.02)
  })
})

describe('emissionLevel', () => {
  it('is the game\'s strength as it is, with no compression and no cap', () => {
    for (const force of [1, 5, 56, 400, 2000]) expect(emissionLevel(force)).toBe(force)
    expect(emissionLevel(0)).toBe(0)
    expect(emissionLevel(-1)).toBe(0)
    expect(emissionLevel(Number.NaN)).toBe(0)
  })
})


describe('baked sun', () => {
  it('uses the exported travel direction and color, or falls back when absent', () => {
    const dynamic = { azimuth: 12, elevation: 80 }
    const dynamicColor: [number, number, number] = [0.8, 0.9, 1]
    const record = { levelupBakedSun: { direction: [-0.243112268, -0.383032009, -0.891169403], color: [1, 0.787753, 0.547712], energy: 8 } }
    const baked = bakedSunOf(record)
    expect(baked?.angles.azimuth).toBeCloseTo(57.6, 0)
    expect(baked?.angles.elevation).toBeCloseTo(63.02056, 4)
    expect(baked?.color).toEqual([1, 0.787753, 0.547712])
    expect(selectSun(baked, dynamic, dynamicColor)).toEqual({ angles: baked?.angles, color: record.levelupBakedSun.color, baked: true })
    const absent = bakedSunOf({})
    expect(selectSun(absent, dynamic, dynamicColor)).toEqual({ angles: dynamic, color: dynamicColor, baked: false })
  })
})

describe('Lighting.compileCapture', () => {
  it('compiles with the view programs, reflection and haze zeroed by uniforms, on a cube target, and restores the scene', async () => {
    const scene = new THREE.Scene()
    const env = new THREE.Texture()
    const probe = new THREE.Texture()
    const haze = new THREE.FogExp2(0xffffff, 0.01)
    const material = new THREE.MeshStandardMaterial({ envMap: probe, envMapIntensity: 0.7 })
    scene.environment = env
    scene.environmentIntensity = 0.5
    scene.fog = haze
    LEVEL_FOG_UNIFORMS.levelFogEnabled.value = 1
    const previous = new THREE.WebGLRenderTarget()
    let active: THREE.WebGLRenderTarget | null = previous
    const seen: unknown[] = []
    let ready = false
    const finish = (): void => { ready = true }
    const renderer = {
      getRenderTarget: () => active,
      setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { active = t },
      compile: (s: THREE.Scene) => {
        seen.push(s.environment === env, s.environmentIntensity, s.fog === haze, haze.density, LEVEL_FOG_UNIFORMS.levelFogEnabled.value,
          material.envMap === probe, material.envMapIntensity, active instanceof THREE.WebGLCubeRenderTarget)
        return new Set([material])
      },
      properties: { get: () => ({ currentProgram: { isReady: () => ready } }) },
    } as unknown as THREE.WebGLRenderer
    // The constructor builds the whole rig; the method needs only these fields.
    const lighting = Object.create(Lighting.prototype) as Lighting
    Object.assign(lighting as object, { renderer, scene, haze, reflections: true, envOf: new Map([[material, probe]]), captureHeld: [] })
    let done = false
    const compiled = lighting.compileCapture().then(() => { done = true })
    // The program-key inputs (environment, fog, envMap) are kept: only uniforms change.
    expect(seen).toEqual([true, 0, true, 0, 0, true, 0, true])
    expect([scene.environment === env, scene.environmentIntensity, haze.density, LEVEL_FOG_UNIFORMS.levelFogEnabled.value, material.envMapIntensity, active === previous])
      .toEqual([true, 0.5, 0.01, 1, 0.7, true])
    LEVEL_FOG_UNIFORMS.levelFogEnabled.value = 0
    await new Promise((r) => setTimeout(r, 30))
    expect(done).toBe(false)
    finish()
    await compiled
    expect(done).toBe(true)
    previous.dispose()
  })
})

describe('withoutHaze', () => {
  it('keeps scene.fog (the program key) and zeroes the haze by uniforms, then restores it', () => {
    const scene = new THREE.Scene()
    const haze = new THREE.FogExp2(0xffffff, 0.02)
    scene.fog = haze
    LEVEL_FOG_UNIFORMS.levelFogEnabled.value = 1
    const seen = withoutHaze(scene, () => [scene.fog === haze, haze.density, LEVEL_FOG_UNIFORMS.levelFogEnabled.value])
    expect(seen).toEqual([true, 0, 0])
    expect([scene.fog === haze, haze.density, LEVEL_FOG_UNIFORMS.levelFogEnabled.value]).toEqual([true, 0.02, 1])
    const linear = new THREE.Fog(0xffffff, 5, 50)
    scene.fog = linear
    expect(withoutHaze(scene, () => linear.near > 1e8 && linear.far > linear.near)).toBe(true)
    expect([linear.near, linear.far]).toEqual([5, 50])
    LEVEL_FOG_UNIFORMS.levelFogEnabled.value = 0
  })
})

describe('Lighting.dispose', () => {
  // A session-cached map keeps its materials for the next match on it. One still bound to the
  // disposed atlas compiled in the next scene's capture before that scene's atlas was live: three
  // wrote the dead atlas's CUBEUV defines, the graft (no live atlas) skipped its rewrite, and the
  // program failed to link (`CUBEUV_MAX_MIP` 9.59..., Live Fire, 2026-12-05).
  it('takes its atlas and probes off the materials it reflected, which outlive it', () => {
    const lighting = new Lighting({ shadowMap: {} } as THREE.WebGLRenderer, new THREE.Scene())
    const atlasTexture = new THREE.Texture()
    atlasTexture.mapping = THREE.CubeUVReflectionMapping
    atlasTexture.image = { width: 306, height: 3086 }
    const probe = new THREE.DataTexture(new Uint8Array(4), 1, 1)
    const inner = lighting as unknown as {
      probeAtlas: unknown
      probeTileOf: Map<THREE.Texture, number>
      envOf: Map<THREE.MeshStandardMaterial, THREE.Texture>
      reflect(m: THREE.MeshStandardMaterial): void
    }
    inner.probeAtlas = { failed: false, tiles: [{ x: 0, y: 0, width: 306, height: 1024, maxMip: 8 }], target: { texture: atlasTexture }, dispose() {} }
    inner.probeTileOf.set(probe, 0)
    // On the atlas: a grafted material (the baked light's hook marks it).
    const onAtlas = new THREE.MeshStandardMaterial()
    new BakedLight([], packAtlas([]), 1).apply(onAtlas)
    // On its own probe: a material without the graft.
    const onProbe = new THREE.MeshStandardMaterial()
    inner.envOf.set(onAtlas, probe)
    inner.envOf.set(onProbe, probe)
    inner.reflect(onAtlas)
    inner.reflect(onProbe)
    expect([onAtlas.envMap, onProbe.envMap]).toEqual([atlasTexture, probe])
    const versions = [onAtlas.version, onProbe.version]
    lighting.dispose()
    expect([onAtlas.envMap, onProbe.envMap]).toEqual([null, null])
    // Recompiled on their next draw, under the next scene's environment.
    expect(onAtlas.version).toBeGreaterThan(versions[0])
    expect(onProbe.version).toBeGreaterThan(versions[1])
  })
})
