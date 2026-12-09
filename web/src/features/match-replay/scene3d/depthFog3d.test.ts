// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import {
  DEPTH_FOG_BEGIN, DEPTH_FOG_PARS, DEPTH_FOG_UNIFORMS, depthFogAt, depthFogComposite, depthFogOf, EXTINCTION_PER_THICKNESS, extinctionOf, fogStartDepth,
  fogStartOf, heightFogTable, layerParams, setDepthFog, setFogStartView, tableLayers, withDepthFogOff, type DepthFogLayer, type FogLayerParams,
} from './depthFog3d'

const M = 1 / 3.048 // game units per meter

// Recharge (infinite-library ground-fog.md): dwsg c4e7ef16 replacements and fogg 6de4be75.
const rgb: [number, number, number] = [0.430812, 0.618309, 1]
const dwsgSky: DepthFogLayer = { enabled: true, cameraRelative: true, base: 4, height: 100, thickness: 0.1, falloffEnd: 4000, color: rgb, intensity: 0.5 }
const dwsgGround: DepthFogLayer = { ...dwsgSky, cameraRelative: false, thickness: 0 }
const foggSky: DepthFogLayer = { enabled: true, cameraRelative: false, base: 0, height: 7, thickness: 0.01, falloffEnd: 100, color: [0.0297716, 0.0641696, 0.0937255], intensity: 1 }
const foggGround: DepthFogLayer = { enabled: true, cameraRelative: false, base: 1, height: 30, thickness: 0.03, falloffEnd: 300, color: [0.289822, 0.587653, 0.75], intensity: 1 }
const recharge = { levelupDepthFog: { sky: dwsgSky, ground: dwsgGround, foggSky, foggGround, ceiling: foggSky, distanceBias: 0, dwsgSky: true, dwsgGround: true, fogg: 0x6de4be75, dwsg: 0xc4e7ef16 } }

/** Density multiplier that makes k equal the thickness, for tests of the table's shape alone. */
const RAW = 1 / EXTINCTION_PER_THICKNESS

/** The layers as the shader takes them, camera-relative bases resolved for a camera at `camZ`. */
function params(sky: DepthFogLayer, ground: DepthFogLayer, camZ: number, density = 1): [FogLayerParams, FogLayerParams] {
  const [s, g] = tableLayers(sky, ground, density, density, 1)
  if (sky.cameraRelative) s.base += camZ
  if (ground.cameraRelative) g.base += camZ
  return [s, g]
}

describe('depthFogOf', () => {
  it('reads the layers with weight 1, and carries Forge field 33 aside without taking it', () => {
    const d = depthFogOf(recharge)!
    expect(d.sky).toEqual(dwsgSky)
    expect(d.foggGround).toEqual(foggGround)
    expect(d).toMatchObject({ weight: 1, forgeIntensity: null, dwsgSky: true, distanceBias: 0 })
    expect(depthFogOf({ ...recharge, levelupForgeLighting: { atmosphericFog: { intensity: 0 } } })).toMatchObject({ weight: 1, forgeIntensity: 0 })
  })
  it('refuses a map without the key or with a malformed layer', () => {
    expect(depthFogOf({})).toBeNull()
    expect(depthFogOf(null)).toBeNull()
    expect(depthFogOf({ levelupDepthFog: { ...recharge.levelupDepthFog, sky: { ...dwsgSky, color: [1, 1] } } })).toBeNull()
    expect(depthFogOf({ levelupDepthFog: { ...recharge.levelupDepthFog, ground: { ...dwsgGround, base: '4' } } })).toBeNull()
  })
})

describe('extinctionOf (exe 0x140557c78)', () => {
  it('is 0.01 x thickness, the Library examples', () => {
    expect(extinctionOf(0.1)).toBeCloseTo(0.001, 12) // Recharge sky
    expect(extinctionOf(5)).toBeCloseTo(0.05, 12) // Aquarius ground
    expect(extinctionOf(1.25)).toBeCloseTo(0.0125, 12) // Live Fire
  })
  it('is exactly 0 at or below 0.0001 and soft up to 0.0002', () => {
    expect(extinctionOf(0)).toBe(0)
    expect(extinctionOf(-1)).toBe(0)
    expect(extinctionOf(0.0001)).toBe(0)
    expect(extinctionOf(0.00015)).toBeCloseTo(0.01 * 0.0001, 12)
    expect(extinctionOf(0.0002)).toBeCloseTo(0.01 * 0.0002, 12)
  })
})

describe('layerParams and tableLayers', () => {
  it('take k from the thickness and the authored color, never the layer intensity', () => {
    const p = layerParams(dwsgSky, 1, 1)
    expect(p.density).toBeCloseTo(0.001, 12)
    expect(p.color).toEqual(rgb)
    expect(p.cap).toBe(4000)
  })
  it("give a sky falloff end of 0 the ground's (exe 0x140557a14)", () => {
    const [s] = tableLayers({ ...dwsgSky, falloffEnd: 0 }, { ...dwsgGround, falloffEnd: 300 }, 1, 1, 1)
    expect(s.cap).toBe(300)
    const [s2] = tableLayers(dwsgSky, { ...dwsgGround, falloffEnd: 300 }, 1, 1, 1)
    expect(s2.cap).toBe(4000)
  })
})

describe('heightFogTable', () => {
  it("draws Recharge's dwsg fog as exp(-0.001 x path) in the sky color inside the ground's zone (T 0.905 over 100 u)", () => {
    const [s, g] = params(dwsgSky, dwsgGround, 10)
    for (const L of [10, 100, 1000]) {
      const r = depthFogComposite(heightFogTable(s, g, 10, 10, L), 1, L, Infinity, Infinity)
      expect(r.transmittance).toBeCloseTo(Math.exp(-0.001 * L), 6)
      r.inscatter.forEach((c, k) => expect(c).toBeCloseTo(rgb[k] * (1 - Math.exp(-0.001 * L)), 6))
    }
    expect(heightFogTable(s, g, 10, 10, 100).transmittance).toBeCloseTo(0.905, 3)
  })
  it('draws Aquarius ground (5) and Live Fire (1.25) at r = 1, f = 1 over 100 u', () => {
    const off: DepthFogLayer = { ...dwsgSky, enabled: false }
    for (const [thickness, want] of [[5, 0.0067], [1.25, 0.2865]] as const) {
      const ground: DepthFogLayer = { ...foggGround, base: 10, height: 50, thickness, falloffEnd: 1000 }
      const [s, g] = params(off, ground, 0)
      expect(heightFogTable(s, g, 0, 0, 100).transmittance).toBeCloseTo(want, 4)
    }
  })
  it("draws the fogg's own Recharge layers as the ground's squared ramp plus the sky at full density below its top", () => {
    const [s, g] = params(foggSky, foggGround, 5, RAW)
    const ramp = (31 - 5) / 30
    for (const meters of [5, 20, 60]) {
      const L = meters * M
      const r = heightFogTable(s, g, 5, 5, L)
      expect(r.transmittance).toBeCloseTo(Math.exp(-(0.03 * ramp * ramp + 0.01) * L), 5)
      // The in-scatter is the density-weighted mix of the two colors, x (1 - T).
      const wG = ramp * ramp * 0.03, wS = 0.01
      r.inscatter.forEach((c, k) => expect(c).toBeCloseTo((wG * foggGround.color[k] + wS * foggSky.color[k]) / (wG + wS) * (1 - r.transmittance), 5))
    }
  })
  it('keeps full density below a base and none above its top, and caps the path at the falloff end', () => {
    const off: DepthFogLayer = { ...dwsgGround, enabled: false }
    const sky: DepthFogLayer = { ...foggSky, base: 50, height: 10, thickness: 0.1, falloffEnd: 1000 }
    const [s, g] = params(sky, off, 0, RAW)
    expect(heightFogTable(s, g, 0, 0, 10).transmittance).toBeCloseTo(Math.exp(-1), 6)
    expect(heightFogTable(s, g, 70, 70, 10).transmittance).toBe(1)
    // Halfway up the ramp: (top - z) / height = 0.5, density x 0.25.
    expect(heightFogTable(s, g, 55, 55, 10).transmittance).toBeCloseTo(Math.exp(-0.25), 3)
    const capped = params({ ...sky, falloffEnd: 3 }, off, 0, RAW)
    expect(heightFogTable(capped[0], capped[1], 0, 0, 10).transmittance).toBeCloseTo(Math.exp(-0.3), 6)
  })
  it('splits a rising path at the layer top', () => {
    const off: DepthFogLayer = { ...dwsgGround, enabled: false }
    const sky: DepthFogLayer = { ...foggSky, base: 0, height: 1e-9, thickness: 0.1, falloffEnd: 1e6 }
    const [s, g] = params(sky, off, 0, RAW)
    // Camera at -10, surface at 10: half the span is below the top (z = 0), so half the path is in the fog.
    expect(heightFogTable(s, g, -10, 10, 40).transmittance).toBeCloseTo(Math.exp(-0.1 * 20), 3)
  })
})

describe('depthFogComposite', () => {
  it('draws nothing at weight 0 and fades past the falloff start', () => {
    const sample = { transmittance: 0.5, inscatter: [0.2, 0.2, 0.2] as [number, number, number] }
    expect(depthFogComposite(sample, 0, 10, Infinity, Infinity)).toEqual({ transmittance: 1, inscatter: [0, 0, 0] })
    const half = depthFogComposite(sample, 1, 15, 10, 20)
    expect(half.transmittance).toBeCloseTo(1, 6)
    expect(half.inscatter[0]).toBeCloseTo(0.1, 6)
    expect(depthFogComposite(sample, 1, 25, 10, 20)).toEqual({ transmittance: 1, inscatter: [0, 0, 0] })
  })
})

describe('the live handle and uniforms', () => {
  it('sets the uniforms from the map and the handle, without new uniform objects', () => {
    const shape = DEPTH_FOG_UNIFORMS.depthFogSkyShape.value
    // Recharge by default: the dwsg-replaced layers at k = 0.01 x thickness, the authored color.
    setDepthFog(depthFogOf(recharge))
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.toArray()).toEqual([1, 1, 0, 1])
    expect(shape.toArray().map((v) => Number(v.toFixed(6)))).toEqual([4, 100, 0.001, 4000])
    expect(DEPTH_FOG_UNIFORMS.depthFogSkyColor.value.toArray()).toEqual(rgb)
    expect(DEPTH_FOG_UNIFORMS.depthFogRelative.value.toArray()).toEqual([1, 0])
    const h = window.__it3dDepthFog!
    expect(h.source).toBe('dwsg')
    h.skyDensity = 2
    expect(DEPTH_FOG_UNIFORMS.depthFogSkyShape.value).toBe(shape)
    expect(shape.z).toBeCloseTo(0.002, 9)
    h.sky!.thickness = 0.05
    expect(shape.z).toBeCloseTo(0.001, 9)
    h.source = 'fogg'
    expect(shape.toArray().map((v) => Number(v.toFixed(6)))).toEqual([0, 7, 0.0002, 100])
    h.probeHaze = false
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.w).toBe(0)
    h.weight = 0.5
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.y).toBe(0.5)
    h.enabled = false
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.x).toBe(0)
    h.reset()
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.toArray()).toEqual([1, 1, 0, 1])
    expect(h.source).toBe('dwsg')
    expect(h.skyDensity).toBe(1)
    // Every map that carries the depth fog draws it (no checked-map list).
    setDepthFog(depthFogOf({ levelupDepthFog: { ...recharge.levelupDepthFog, fogg: 0x897e793a } }))
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.x).toBe(1)
    expect(h.at([100])[0].transmittance).toBeCloseTo(Math.exp(-0.1), 6)
    expect(withDepthFogOff(() => DEPTH_FOG_UNIFORMS.depthFogParams.value.x)).toBe(0)
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.x).toBe(1)
    setDepthFog(null)
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.x).toBe(0)
    expect(depthFogAt([1])).toEqual([])
  })
  it('takes a negative distance bias as a hard fog start AND adds it to the path (Library look-fog-sky.md)', () => {
    setDepthFog(depthFogOf({ levelupDepthFog: { ...recharge.levelupDepthFog, distanceBias: -5 } }))
    const h = window.__it3dDepthFog!
    expect(DEPTH_FOG_UNIFORMS.depthFogParams.value.z).toBe(-5)
    const [near, far] = h.at([4, 100])
    expect(near.transmittance).toBe(1)
    expect(near.added).toEqual([0, 0, 0])
    // Past the start the path is D + bias: 95 u at 100 u.
    expect(far.transmittance).toBeCloseTo(Math.exp(-0.001 * 95), 6)
    // A positive bias (btb_engine +200) cuts nothing and lengthens the path.
    h.distanceBias = 200
    expect(h.at([4])[0].transmittance).toBeCloseTo(Math.exp(-0.001 * 204), 6)
    expect(DEPTH_FOG_BEGIN).toContain('depthFogDist + depthFogParams.z')
    h.reset()
    setDepthFog(null)
  })
  it('cuts at a view-depth plane only for a negative bias with Bruneton 0 (Library look-fog-sky.md)', () => {
    expect(fogStartOf(-10, 0)).toBe(10)
    expect(fogStartOf(-10, null)).toBe(10)
    expect(fogStartOf(-10, 0.5)).toBe(0) // every Forge canvas (Solitude): no cut
    expect(fogStartOf(200, 0)).toBe(0) // btb_engine: no cut
    // Recharge at 78 deg horizontal FOV, 16:9: about 7.3 u at the screen center, 10 u along the corner rays.
    const tx = Math.tan((78 / 2) * Math.PI / 180), ty = tx * 9 / 16
    expect(fogStartDepth(10, tx, ty)).toBeCloseTo(7.3, 1)
    const camera = new THREE.PerspectiveCamera(2 * Math.atan(ty) * 180 / Math.PI, 16 / 9, 0.1, 1000)
    setDepthFog(depthFogOf({ levelupDepthFog: { ...recharge.levelupDepthFog, distanceBias: -10 }, levelupSky: { scatteringFog: { brunetonIntensity: 0 } } }))
    setFogStartView(camera.projectionMatrix)
    expect(DEPTH_FOG_UNIFORMS.depthFogCut.value).toBeCloseTo(fogStartDepth(10, tx, ty), 5)
    // The cut stands with the depth fog itself off: it gates the volumetric fog too.
    window.__it3dDepthFog!.enabled = false
    expect(DEPTH_FOG_UNIFORMS.depthFogCut.value).toBeCloseTo(fogStartDepth(10, tx, ty), 5)
    setDepthFog(depthFogOf({ levelupDepthFog: { ...recharge.levelupDepthFog, distanceBias: -10 }, levelupSky: { scatteringFog: { brunetonIntensity: 1 } } }))
    expect(DEPTH_FOG_UNIFORMS.depthFogCut.value).toBe(0)
    setDepthFog(null)
    setFogStartView(new THREE.Matrix4())
    expect(DEPTH_FOG_UNIFORMS.depthFogCut.value).toBe(0)
    // The GLSL tests view depth, never the spherical distance.
    expect(DEPTH_FOG_BEGIN).toContain('-vLevelFogPosition.z >= depthFogCut')
    expect(DEPTH_FOG_BEGIN).not.toContain('length(vLevelFogPosition) >=')
  })
  it('names every uniform it reads in its GLSL', () => {
    for (const name of Object.keys(DEPTH_FOG_UNIFORMS)) expect(DEPTH_FOG_PARS + DEPTH_FOG_BEGIN).toContain(name)
  })
})
