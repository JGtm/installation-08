// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { appendMoments, momentsSlot, packAtlas, readBakedRegions, readDepthRamps, readSkyLight } from './bakedLight'
import { Lighting, sampleHazeProbe, sampleProbeMean } from './lighting'
import { BakedLight, depthRampAt } from './bakedLightShader'
import { appendLampData, buildLampGrid } from './clusteredLights'

const TILE_TEXELS = 64

/** An R11G11B10 texel: three 11-, 11- and 10-bit floats (biased-15 exponent, unsigned). */
function packed(r: number, g: number, b: number): number {
  const small = (v: number, mantissa: number) => {
    if (v === 0) return 0
    const e = Math.floor(Math.log2(v))
    const m = Math.round((v / 2 ** e - 1) * (1 << mantissa))
    return ((e + 15) << mantissa) | m
  }
  return (small(r, 6) | (small(g, 6) << 11) | (small(b, 5) << 22)) >>> 0
}

function region(count: [number, number, number], fill: (probe: number) => number) {
  const [nx, ny, nz] = count
  const texels = new Uint32Array(nx * ny * nz * TILE_TEXELS)
  const row = nx * 8
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        for (let j = 0; j < 8; j++)
          for (let i = 0; i < 8; i++) texels[z * row * ny * 8 + (y * 8 + j) * row + x * 8 + i] = fill(x + nx * (y + ny * z))
  return texels
}

function half(h: number): number {
  return THREE.DataUtils.fromHalfFloat(h)
}

it('samples different fog-path midpoints from the same camera cell', async () => {
  const texels = region([3, 1, 1], k => k === 0 ? packed(1, 1, 1) : k === 1 ? packed(2, 1, 0.5) : packed(0.5, 1, 2))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [6, 2, 2], count: [3, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const atlas = packAtlas(regions), camera = new THREE.Vector3(0, 1, -1), out = new THREE.Color()
  expect(sampleHazeProbe(regions, atlas, camera, new THREE.Vector3(5, 1, -1), 0, 10, out)).toBe(true)
  expect(out.toArray()).toEqual([2, 1, 0.5])
  expect(sampleHazeProbe(regions, atlas, camera, new THREE.Vector3(10, 1, -1), 0, 10, out)).toBe(true)
  expect(out.toArray()).toEqual([0.5, 1, 2])
})

it('keeps the fallback when the fog-path midpoint is outside all regions', async () => {
  const texels = region([1, 1, 1], () => packed(1, 1, 1))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 2, 2], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const fallback = new THREE.Color(0.2, 0.3, 0.4)
  expect(sampleHazeProbe(regions, packAtlas(regions), new THREE.Vector3(0, 1, -1), new THREE.Vector3(10, 1, -1), 0, 10, fallback)).toBe(false)
  expect(fallback.toArray()).toEqual([0.2, 0.3, 0.4])
})

describe('readBakedRegions', () => {
  it("reads each region and numbers its probes following the previous ones", async () => {
    const views = [region([2, 1, 1], () => 1), region([1, 1, 3], () => 1)]
    const parser = { getDependency: async (_: 'bufferView', i: number) => views[i].buffer as ArrayBuffer }
    const extras = {
      levelupProbes: {
        tile: 8,
        regions: [
          { min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [0.5, 0.5], irradiance: 0 },
          { min: [0, 0, 0], max: [1, 1, 3], count: [1, 1, 3], priority: 2, blend: [0.5, 0.25], irradiance: 1 },
        ],
      },
    }
    const regions = await readBakedRegions(extras, parser)
    expect(regions?.map((r) => r.base)).toEqual([0, 2])
    expect(regions?.[1].blend.toArray()).toEqual([0.5, 0.25])
  })

  it("returns null without probes, or when a view doesn't match its grid's size", async () => {
    const parser = { getDependency: async () => new Uint32Array(10).buffer as ArrayBuffer }
    expect(await readBakedRegions({}, parser)).toBeNull()
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [1, 1, 1], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
    expect(await readBakedRegions(extras, parser)).toBeNull()
  })
})

describe('the probe frame (himap Y flip, Library native-probe-moments.md)', () => {
  // The GLB carries each region in the frame himap returns since its Y flip: probe y at row block
  // y, tile rows toward +Y. The atlas must put probe (x, y, z)'s row j at its tile's row j, which
  // the shader reads as direction +Y with oct.y = n.y (bakedProbe: rows = (oct.y * 0.5 + 0.5) * 6).
  it("puts row block y of slice z at probe (x, y, z)'s tile, rows in order", async () => {
    const [nx, ny, nz] = [2, 3, 2]
    const row = nx * 8
    const texels = new Uint32Array(nx * ny * nz * TILE_TEXELS)
    // Each texel encodes (probe y, tile row j) as a distinct value.
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++)
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) texels[z * row * ny * 8 + (y * 8 + j) * row + x * 8 + i] = packed(1 + y, 1 + j / 8, 1 + z)
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 3, 2], count: [nx, ny, nz], priority: 1, blend: [1, 1], irradiance: 0 }] } }
    const atlas = packAtlas((await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!)
    const data = atlas.irradiance.image.data as unknown as Uint16Array
    const width = atlas.irradiance.image.width
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const k = x + nx * (y + ny * z)
      for (let j = 0; j < 8; j++) {
        const o = (j * width + k * 8 + 3) * 4
        expect([half(data[o]), half(data[o + 1]), half(data[o + 2])]).toEqual([1 + y, 1 + j / 8, 1 + z])
      }
    }
  })
})

describe('probe moments', () => {
  const momentsOf = (count: [number, number, number], value: (probe: number, i: number, j: number) => [number, number]) => {
    const [nx, ny, nz] = count
    const row = nx * 16
    const out = new Uint16Array(nx * ny * nz * 256 * 2)
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++)
      for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
        const t = (z * row * ny * 16 + (y * 16 + j) * row + x * 16 + i) * 2
        const [a, b] = value(x + nx * (y + ny * z), i, j)
        out[t] = THREE.DataUtils.toHalfFloat(a)
        out[t + 1] = THREE.DataUtils.toHalfFloat(b)
      }
    return out
  }

  it('reads moments and the normal bias only with both, and numbers the slots of regions that have them', async () => {
    const a = region([2, 1, 1], () => packed(1, 1, 1)), b = region([1, 1, 1], () => packed(1, 1, 1)), c = region([3, 1, 1], () => packed(1, 1, 1))
    const ma = momentsOf([2, 1, 1], () => [1, 1]), mc = momentsOf([3, 1, 1], () => [1, 1])
    const views = [a.buffer, b.buffer, c.buffer, ma.buffer, mc.buffer] as ArrayBuffer[]
    const extras = {
      levelupProbes: {
        tile: 8,
        momentsTile: 16,
        regions: [
          { min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [1, 1], irradiance: 0, moments: 3, normalBias: 0.1 },
          { min: [0, 0, 0], max: [1, 1, 1], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 1, normalBias: 0.1 },
          { min: [0, 0, 0], max: [3, 1, 1], count: [3, 1, 1], priority: 1, blend: [1, 1], irradiance: 2, moments: 4, normalBias: 0.25 },
        ],
      },
    }
    const regions = (await readBakedRegions(extras, { getDependency: async (_: 'bufferView', i: number) => views[i] }))!
    expect(regions.map(r => r.momentsBase)).toEqual([0, -1, 2])
    expect(regions.map(r => r.normalBias)).toEqual([0.1, 0, 0.25])
    // No momentsTile (a map built before BuildFormat 91): no moments anywhere.
    const old = { levelupProbes: { ...extras.levelupProbes, momentsTile: undefined } }
    expect((await readBakedRegions(old, { getDependency: async (_: 'bufferView', i: number) => views[i] }))!.map(r => r.momentsBase)).toEqual([-1, -1, -1])
  })

  it("appends each probe's moments tile below the atlas, two probes per tile in RG and BA, in the irradiance's frame", async () => {
    const count: [number, number, number] = [3, 2, 1]
    const texels = region(count, () => packed(1, 1, 1))
    // Probe k's texel (i, j): mean = k + 1, mean squared = 1 + j / 16 (row j toward +Y).
    const moments = momentsOf(count, (k, _i, j) => [k + 1, 1 + j / 16])
    const views = [texels.buffer, moments.buffer] as ArrayBuffer[]
    const extras = { levelupProbes: { tile: 8, momentsTile: 16, regions: [{ min: [0, 0, 0], max: [3, 2, 1], count, priority: 1, blend: [1, 1], irradiance: 0, moments: 1, normalBias: 0.2 }] } }
    const regions = (await readBakedRegions(extras, { getDependency: async (_: 'bufferView', i: number) => views[i] }))!
    const atlas = packAtlas(regions)
    const before = atlas.irradiance.image.height
    expect(appendMoments(atlas, regions)).toBe(true)
    expect(atlas.momentsRow).toBe(before)
    expect(atlas.irradiance.image.height).toBe(before + 16)
    const data = atlas.irradiance.image.data as unknown as Uint16Array
    const width = atlas.irradiance.image.width
    for (let k = 0; k < 6; k++) {
      const at = momentsSlot(k, atlas.momentsRow!)
      expect(at.channel).toBe(k % 2 === 0 ? 0 : 2)
      expect(at.x).toBe(Math.floor(k / 2) * 16)
      for (const j of [0, 5, 15]) {
        const o = ((at.y + j) * width + at.x + 7) * 4 + at.channel
        expect([half(data[o]), half(data[o + 1])]).toEqual([k + 1, 1 + j / 16])
      }
    }
  })

  it('goes below the lamp data, leaving its offsets where they were, and keeps the float atlas float', async () => {
    const texels = region([1, 1, 1], () => packed(1, 1, 1))
    const moments = momentsOf([1, 1, 1], () => [0.5, 0.75])
    const views = [texels.buffer, moments.buffer] as ArrayBuffer[]
    const extras = { levelupProbes: { tile: 8, momentsTile: 16, regions: [{ min: [0, 0, 0], max: [1, 1, 1], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0, moments: 1, normalBias: 0.1 }] } }
    const regions = (await readBakedRegions(extras, { getDependency: async (_: 'bufferView', i: number) => views[i] }))!
    const atlas = packAtlas(regions)
    const lamp = { kind: 'omni' as const, position: new THREE.Vector3(0.5, 0.5, 0.5), direction: new THREE.Vector3(0, -1, 0), color: new THREE.Color(1, 1, 1), energy: 1, range: 2, cone: [0, 90] as [number, number], fogIntensity: 0 }
    const offsets = appendLampData(atlas, buildLampGrid([lamp]), [lamp])
    const lampRows = atlas.irradiance.image.height
    const records = (atlas.irradiance.image.data as unknown as Float32Array).slice(offsets.records * 4, offsets.records * 4 + 4)
    expect(appendMoments(atlas, regions)).toBe(true)
    expect(atlas.momentsRow).toBe(lampRows)
    const data = atlas.irradiance.image.data as unknown as Float32Array
    expect(data).toBeInstanceOf(Float32Array)
    expect(Array.from(data.slice(offsets.records * 4, offsets.records * 4 + 4))).toEqual(Array.from(records))
    const o = ((lampRows + 3) * atlas.irradiance.image.width + 3) * 4
    expect([data[o], data[o + 1]]).toEqual([0.5, 0.75])
  })

  it('leaves the atlas as it is without moments', async () => {
    const texels = region([1, 1, 1], () => packed(1, 1, 1))
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [1, 1, 1], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
    const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
    const atlas = packAtlas(regions)
    const texture = atlas.irradiance
    expect(appendMoments(atlas, regions)).toBe(false)
    expect(atlas.irradiance).toBe(texture)
    expect(atlas.momentsRow).toBeUndefined()
  })
})

describe('packAtlas', () => {
  it('converts the game texels to half-floats and marks buried probes', async () => {
    // Probe 0: (0.25, 1.5, 3); probe 1: buried (all zero).
    const texels = region([2, 1, 1], (k) => (k === 0 ? packed(0.25, 1.5, 3) : 0))
    const parser = { getDependency: async () => texels.buffer as ArrayBuffer }
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
    const regions = await readBakedRegions(extras, parser)
    const atlas = packAtlas(regions!)
    expect(atlas.total).toBe(2)
    expect(atlas.activeCount).toBe(1)
    const data = atlas.irradiance.image.data as unknown as Uint16Array
    const width = atlas.irradiance.image.width
    const at = (x: number, y: number) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4), half)
    expect(at(3, 3)).toEqual([0.25, 1.5, 3, 1])
    expect(at(8 + 3, 3)).toEqual([0, 0, 0, 0])
  })

  it('appends one mean texel per probe after the tiles, alpha active', async () => {
    const texels = region([2, 1, 1], (k) => (k === 0 ? packed(0.25, 1.5, 3) : 0))
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
    const regions = await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer })
    const atlas = packAtlas(regions!)
    const data = atlas.irradiance.image.data as unknown as Uint16Array
    const width = atlas.irradiance.image.width
    expect(atlas.means).toBe(8 * width)
    expect(atlas.irradiance.image.height).toBe(9)
    const mean = (k: number) => Array.from(data.slice((atlas.means! + k) * 4, (atlas.means! + k) * 4 + 4), half)
    expect(mean(0)[0]).toBeCloseTo(0.25, 2); expect(mean(0)[1]).toBeCloseTo(1.5, 2); expect(mean(0)[2]).toBeCloseTo(3, 2); expect(mean(0)[3]).toBe(1)
    expect(mean(1)).toEqual([0, 0, 0, 0])
  })

  it('stores 1 + the sky visibility in an active tile, 0 in a buried one, and the squared mean in its mean texel', async () => {
    const texels = region([2, 1, 1], (k) => (k === 0 ? packed(0.25, 1.5, 3) : 0))
    const sky = new Uint8Array(texels.length).fill(51) // 0.2 stored, 0.04 once squared
    const views = [texels.buffer as ArrayBuffer, sky.buffer as ArrayBuffer]
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [1, 1], irradiance: 0, skyVis: 1 }] } }
    const regions = await readBakedRegions(extras, { getDependency: async (_: 'bufferView', i: number) => views[i] })
    expect(regions![0].skyVis?.length).toBe(texels.length)
    const atlas = packAtlas(regions!)
    expect(atlas.skyVis).toBe(true)
    const data = atlas.irradiance.image.data as unknown as Uint16Array
    const width = atlas.irradiance.image.width
    const alpha = (x: number, y: number) => half(data[(y * width + x) * 4 + 3])
    expect(alpha(0, 0)).toBeCloseTo(1.2, 2) // the border too: the game's own wrap
    expect(alpha(3, 3)).toBeCloseTo(1.2, 2)
    expect(alpha(8 + 3, 3)).toBe(0)
    expect(half(data[(atlas.means! + 0) * 4 + 3])).toBeCloseTo(1.04, 2)
    expect(half(data[(atlas.means! + 1) * 4 + 3])).toBe(0)
  })

  it('keeps the sky term off when a region carries no sky visibility', async () => {
    const texels = region([1, 1, 1], () => packed(1, 1, 1))
    const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [1, 1, 1], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
    const atlas = packAtlas((await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!)
    expect(atlas.skyVis).toBe(false)
    expect(half((atlas.irradiance.image.data as unknown as Uint16Array)[3])).toBe(1)
  })
})

describe('readSkyLight', () => {
  const sky = { staticTint: [1, 1, 1], staticIntensity: 1, skyTint: [0.217, 0.338, 0.357], skyIntensity: 2.2, skyColors: [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], axes: '+Z,+X,-X,+Y,-Y' }

  it("multiplies each tint by its intensity (Recharge's pvSkyTint 0.477, 0.744, 0.785)", () => {
    const s = readSkyLight({ levelupSky: sky })!
    expect(s.tint.x).toBeCloseTo(0.477, 3); expect(s.tint.y).toBeCloseTo(0.744, 3); expect(s.tint.z).toBeCloseTo(0.785, 3)
    expect(s.staticTint.toArray()).toEqual([1, 1, 1])
    expect(s.colors).toHaveLength(5)
  })

  it("takes a Forge map's Sky Light and Light Bounce intensities over the canvas's", () => {
    const s = readSkyLight({ levelupSky: sky, levelupForgeLighting: { skyLight: { intensity: 1 }, lightBounce: { intensity: 0.5 } } })!
    expect(s.tint.x).toBeCloseTo(0.217, 3)
    expect(s.staticTint.toArray()).toEqual([0.5, 0.5, 0.5])
  })

  it("takes a Forge map's Sky Light tint and directional colors over the canvas's, keeping the canvas where a color is null", () => {
    const s = readSkyLight({ levelupSky: sky, levelupForgeLighting: { skyLight: { intensity: 2, tintRgb: [0.652, 0.465, 0.267], directionalRgb: [null, [0.5, 0.25, 0.125], null, null, null] } } })!
    expect(s.tint.x).toBeCloseTo(1.304, 3); expect(s.tint.z).toBeCloseTo(0.534, 3)
    expect(s.colors[0].toArray()).toEqual([1, 1, 1])
    expect(s.colors[1].toArray()).toEqual([0.5, 0.25, 0.125])
    // A malformed list (not five entries) leaves every canvas color.
    expect(readSkyLight({ levelupSky: sky, levelupForgeLighting: { skyLight: { directionalRgb: [[0, 0, 0]] } } })!.colors[0].toArray()).toEqual([1, 1, 1])
  })

  it("reads the CVW Light Controls into the shader's mask (bit 0 enabled, bit 1 first person), null without them", () => {
    const cvw = { enabled: 1, firstPerson: 1, skyScalar: 1.5, bounceScalar: 1.5, indirectNear: 5, indirectFar: 30, indirectNearAmount: 3, indirectFarAmount: 15, bounceShaping: 0.98, directIntensityFirstPerson: 0.03 }
    expect(readSkyLight({ levelupSky: { ...sky, cvw } })!.cvw).toEqual({ mask: 3, skyScalar: 1.5, bounceScalar: 1.5, indirectNear: 5, indirectFar: 30, indirectNearAmount: 3, indirectFarAmount: 15, bounceShaping: 0.98, teamOverride: 0, direct: null })
    expect(readSkyLight({ levelupSky: { ...sky, cvw: { ...cvw, firstPerson: 0 } } })!.cvw!.mask).toBe(1)
    expect(readSkyLight({ levelupSky: { ...sky, cvw: { ...cvw, teamOverride: 2 } } })!.cvw!.teamOverride).toBe(2)
    expect(readSkyLight({ levelupSky: sky })!.cvw).toBeNull()
    expect(readSkyLight({ levelupSky: { ...sky, cvw: { ...cvw, skyScalar: undefined } } })!.cvw).toBeNull()
  })

  it("reads the CVW direct half with the CPU's amounts, intensity x near/far amount (Library indirect-scale.md, CVW direct light)", () => {
    // Live Fire's root words (Library indirect-scale.md section 2 table).
    const cvw = {
      enabled: 1, firstPerson: 1, skyScalar: 1.5, bounceScalar: 1.5, indirectNear: 5, indirectFar: 30, indirectNearAmount: 3, indirectFarAmount: 15, bounceShaping: 0.98,
      lightDirection: [0, 0, 1], lightColor: [0.391573, 0.491021, 0.701102], directIntensity: 2, directIntensityFirstPerson: 0.03, directNear: 5, directFar: 30, directNearAmount: 0.2, directFarAmount: 1.5,
    }
    expect(readSkyLight({ levelupSky: { ...sky, cvw } })!.cvw!.direct).toEqual({
      direction: [0, 0, 1], color: [0.391573, 0.491021, 0.701102], intensityFirstPerson: 0.03, near: 5, far: 30, nearAmount: 0.4, farAmount: 3,
    })
    // The indirect half stands without the direct one; a malformed direct half is null on its own.
    expect(readSkyLight({ levelupSky: { ...sky, cvw: { ...cvw, lightColor: [1, 1] } } })!.cvw!.direct).toBeNull()
    expect(readSkyLight({ levelupSky: { ...sky, cvw: { ...cvw, directFar: Number.NaN } } })!.cvw!.mask).toBe(3)
  })

  it('returns null without the block, or with a malformed one', () => {
    expect(readSkyLight({})).toBeNull()
    expect(readSkyLight({ levelupSky: { ...sky, skyColors: sky.skyColors.slice(0, 4) } })).toBeNull()
    expect(readSkyLight({ levelupSky: { ...sky, axes: '+X,+Y' } })).toBeNull()
  })
})

it('samples the solid-angle mean of the nearest active probe at a world position', async () => {
  const texels = region([2, 1, 1], k => k ? packed(2, 1, 0.5) : packed(0.25, 1.5, 3))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const result = new THREE.Color()
  expect(sampleProbeMean(regions, packAtlas(regions), new THREE.Vector3(1.5, 0.5, -0.5), result)).toBe(true)
  expect(result.r).toBeCloseTo(2); expect(result.g).toBeCloseTo(1); expect(result.b).toBeCloseTo(0.5)
})

it('samples probe values after the lamp atlas converts them to floats', async () => {
  const texels = region([2, 1, 1], k => k ? packed(0.25, 1.5, 3) : 0)
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [2, 1, 1], count: [2, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const atlas = packAtlas(regions)
  appendLampData(atlas, buildLampGrid([]), [])
  const result = new THREE.Color()
  expect(sampleProbeMean(regions, atlas, new THREE.Vector3(1.5, 0.5, -0.5), result)).toBe(true)
  expect(result.r).toBeCloseTo(0.25); expect(result.g).toBeCloseTo(1.5); expect(result.b).toBeCloseTo(3)
})

it('rejects zero and non-finite probe means even when the tile is marked active', async () => {
  const texels = region([1, 1, 1], () => packed(1, 1, 1))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [1, 1, 1], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const atlas = packAtlas(regions)
  appendLampData(atlas, buildLampGrid([]), [])
  const data = atlas.irradiance.image.data as unknown as Float32Array
  const width = atlas.irradiance.image.width
  for (let y = 1; y <= 6; y++) for (let x = 1; x <= 6; x++) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3)
  const pos = new THREE.Vector3(0.5, 0.5, -0.5), result = new THREE.Color()
  expect(sampleProbeMean(regions, atlas, pos, result)).toBe(false)
  data[(width + 1) * 4] = Infinity
  expect(sampleProbeMean(regions, atlas, pos, result)).toBe(false)
})

it('reports linear fog light on the surface probe scale', async () => {
  const texels = region([1, 1, 1], () => packed(0.25, 0.5, 1))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [10, 10, 10], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const atlas = packAtlas(regions)
  const lighting = new Lighting({ shadowMap: {} } as THREE.WebGLRenderer, new THREE.Scene())
  lighting.setLevelFog({ tint: [1, 1, 1], density: 0.02, near: 0, far: 40, indirectIntensity: 2, lightIntensity: 0.5 })
  lighting.setLevelHaze(true)
  lighting.takeGameLight(new BakedLight(regions, atlas, 1))
  lighting.updateHazeLight(new THREE.Vector3(5, 5, -5), 1000)
  const snapshot = window.__it3dLevelFog!
  // The uniform carries the game's noise-remap mean (HAZE_NOISE_MEAN, 0.9) on top of the level's density.
  expect(snapshot).toMatchObject({ enabled: true, density: 0.02 * 0.9, near: 0, far: 40, bakedIntensity: 1, indirectIntensity: 2 })
  expect(snapshot.nearFade).toBe(false)
  expect(snapshot.opacityAt[10]).toBeCloseTo(0.181269, 6)
  expect(snapshot.volumetricScale).toEqual([0.01, 0.01, 0.01])
  expect(snapshot.probe).toEqual([0.25, 0.5, 1])
  expect(snapshot.cell).toBe(0)
  expect(snapshot.position).toEqual([5, 5, 5])
  for (let i = 0; i < 3; i++) {
    const surface = snapshot.probe![i] * snapshot.bakedIntensity! * 0.5 / Math.PI
    expect(snapshot.color[i]).toBeCloseTo(surface * 4 / Math.PI) // the fill's indirect / pi (fogIndirect)
  }
  lighting.setLevelHaze(false)
  expect(window.__it3dLevelFog!.enabled).toBe(false)
  lighting.dispose()
})

it('uses hemisphere fog when an active probe has zero irradiance', async () => {
  const texels = region([1, 1, 1], () => packed(1, 1, 1))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [10, 10, 10], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const atlas = packAtlas(regions), scene = new THREE.Scene()
  const lighting = new Lighting({ shadowMap: {} } as THREE.WebGLRenderer, scene)
  lighting.setLevelFog({ tint: [1, 1, 1], density: 0.1, near: 0, far: 20, indirectIntensity: 2, lightIntensity: 1 })
  lighting.setLevelHaze(true)
  const fallback = (scene.fog as THREE.FogExp2).color.clone()
  lighting.takeGameLight(new BakedLight(regions, atlas, 1))
  const data = atlas.irradiance.image.data as unknown as Uint16Array, width = atlas.irradiance.image.width
  for (let y = 1; y <= 6; y++) for (let x = 1; x <= 6; x++) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3)
  lighting.updateHazeLight(new THREE.Vector3(2, 3, -4), 1000)
  expect(window.__it3dLevelFog).toMatchObject({ probe: null, cell: 0, position: [2, 4, 3] })
  expect((scene.fog as THREE.FogExp2).color.equals(fallback)).toBe(true)
  lighting.dispose()
})



it('lights haze from the camera probe, throttles small moves, and falls back outside probes', async () => {
  const texels = region([1, 1, 1], () => packed(2, 1, 0.5))
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [10, 10, 10], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0 }] } }
  const regions = (await readBakedRegions(extras, { getDependency: async () => texels.buffer as ArrayBuffer }))!
  const atlas = packAtlas(regions), scene = new THREE.Scene()
  const lighting = new Lighting({ shadowMap: {} } as THREE.WebGLRenderer, scene)
  lighting.setLevelFog({ tint: [0.5, 0.25, 1], density: 0.1, near: 0, far: 20, indirectIntensity: 2, lightIntensity: 1 })
  lighting.setLevelHaze(true)
  const fog = scene.fog as THREE.FogExp2, fallback = fog.color.clone()
  lighting.updateHazeLight(new THREE.Vector3(5, 5, -5), 1000)
  expect(fog.color.equals(fallback)).toBe(true)
  lighting.takeGameLight(new BakedLight(regions, atlas, Math.PI))
  lighting.updateHazeLight(new THREE.Vector3(5, 5, -5), 1100)
  // The game's fill divides the indirect intensity by pi (fogIndirect).
  expect(fog.color.r).toBeCloseTo(2 / Math.PI); expect(fog.color.g).toBeCloseTo(0.5 / Math.PI); expect(fog.color.b).toBeCloseTo(1 / Math.PI)
  const data = atlas.irradiance.image.data as unknown as Uint16Array
  data.fill(0)
  lighting.updateHazeLight(new THREE.Vector3(5.5, 5, -5), 1350)
  expect(fog.color.r).toBeCloseTo(2 / Math.PI)
  lighting.updateHazeLight(new THREE.Vector3(11, 5, -5), 1600)
  expect(fog.color.r).toBeLessThan(2 / Math.PI)
  lighting.updateHazeLight(new THREE.Vector3(11, 5, -5), 4100)
  expect(fog.color.r).toBeCloseTo(fallback.r, 3)
})


it('adds the sky ambient and tint to the haze probe and switches it live', async () => {
  const texels = region([1, 1, 1], () => packed(0.0625, 0.0625, 0.0625))
  const vis = new Uint8Array(texels.length).fill(255)
  const extras = { levelupProbes: { tile: 8, regions: [{ min: [0, 0, 0], max: [10, 10, 10], count: [1, 1, 1], priority: 1, blend: [1, 1], irradiance: 0, skyVis: 1 }] } }
  const views = [texels.buffer as ArrayBuffer, vis.buffer as ArrayBuffer]
  const regions = (await readBakedRegions(extras, { getDependency: async (_, i) => views[i] }))!
  const sky = { colors: [1, 2, 3, 4, 5].map(n => new THREE.Vector3(n, n, n)), tint: new THREE.Vector3(0.477, 0.744, 0.785), staticTint: new THREE.Vector3(1, 1, 1) }
  const lighting = new Lighting({ shadowMap: {} } as THREE.WebGLRenderer, new THREE.Scene())
  lighting.setLevelFog({ tint: [1, 1, 1], density: 0.02, near: 0, far: 40, indirectIntensity: 1, lightIntensity: 1 })
  lighting.setLevelHaze(true)
  lighting.takeGameLight(new BakedLight(regions, packAtlas(regions), Math.PI, [], sky))
  lighting.updateHazeLight(new THREE.Vector3(5, 5, -5), 1000)
  const probe = window.__it3dLevelFog!.probe!
  const mean = 1 / 4 + (2 + 3 + 4 + 5) / 6
  for (let i = 0; i < 3; i++) expect(probe[i]).toBeCloseTo(0.0625 + mean * sky.tint.getComponent(i), 5)
  expect(probe[1]).toBeGreaterThan(probe[0]); expect(probe[2]).toBeGreaterThan(probe[0])
  window.__it3dHazeSky = { on: false }
  expect(window.__it3dLevelFog!.probe).toEqual([0.0625, 0.0625, 0.0625])
  window.__it3dHazeSky!.on = true
  expect(window.__it3dLevelFog!.probe![1]).toBeCloseTo(probe[1], 5)
  lighting.dispose()
})

describe('the deferred pass depth ramps (dwsg Dynamic Sky, levelupSky.depthRamps)', () => {
  const streets = { sky: [1, 1, 1, 1], probe: [1, 1, 1, 1], master: [1, 0, 50, 100] }

  it('reads the three ramps as near, far, near distance, far distance', () => {
    expect(readDepthRamps(streets)?.master).toEqual({ near: 1, far: 0, nearDistance: 50, farDistance: 100 })
  })

  it('reads none when a ramp is missing or not finite (the shader keeps every ramp at 1)', () => {
    expect(readDepthRamps(undefined)).toBeNull()
    expect(readDepthRamps({ ...streets, master: [1, 0, 50] })).toBeNull()
    expect(readDepthRamps({ ...streets, sky: [1, Number.NaN, 1, 1] })).toBeNull()
  })

  it('evaluates the master scalar as the game: 1 to 50 u, 0 from 100 u, linear between', () => {
    const master = readDepthRamps(streets)!.master
    expect(depthRampAt(master, 10)).toBe(1)
    expect(depthRampAt(master, 50)).toBe(1)
    expect(depthRampAt(master, 75)).toBeCloseTo(0.5, 12)
    expect(depthRampAt(master, 100)).toBe(0)
    expect(depthRampAt(master, 400)).toBe(0)
    expect(depthRampAt(null, 400)).toBe(1)
  })

  it('carries the ramps on the sky light', () => {
    const sky = { staticTint: [1, 1, 1], staticIntensity: 1, skyTint: [1, 1, 1], skyIntensity: 1, skyColors: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], axes: '+Z,+X,-X,+Y,-Y', depthRamps: streets }
    expect(readSkyLight({ levelupSky: sky })?.ramps?.master.farDistance).toBe(100)
  })
})