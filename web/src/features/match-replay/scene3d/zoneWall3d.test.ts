// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ObjectiveElementReady } from '../layers/objectivesLayer'
import { warmDrawn } from './compileReady3d'
import { WaterSnapshot } from './water3d'
import {
  BOX_WALL_LAW,
  CYLINDER_WALL_LAW,
  kothU,
  kothV,
  kothWOf,
  parseZoneWallIndex,
  roundEven,
  wallVertex,
  zoneWallGeometry,
  zoneWallPixel,
  ZoneWalls,
  type WallDims,
  type WallTexels,
} from './zoneWall3d'

const hill = (over: Partial<ObjectiveElementReady> = {}): ObjectiveElementReady => ({
  role: 'hill', team: -1, x: 10, y: 20, z: 3, kind: 'zone', family: 'cylinder',
  halfX: 0, halfY: 0, radius: 4, fwd: { x: 1, y: 0 }, upZ: 2.5, downZ: 0.5, typeId: -1476457415, ...over,
})

describe('the wall coordinates', () => {
  it('V is twice the height above the origin: -2 koth_nh at the bottom, 2 koth_ph at the top', () => {
    expect(kothV(0, 2.5, 0.5)).toBeCloseTo(-1)
    expect(kothV(1, 2.5, 0.5)).toBeCloseTo(5)
    // the origin's height (DownZ above the bottom) is V = 0
    expect(kothV(0.5 / 3, 2.5, 0.5)).toBeCloseTo(0)
  })

  it('U goes round a whole number of tiles (HLSL round, half to even)', () => {
    expect(kothU(1, 4)).toBe(48)
    expect(kothU(0.5, 4)).toBe(24)
    expect(roundEven(2.5)).toBe(2)
    expect(roundEven(3.5)).toBe(4)
    expect(roundEven(-2.5)).toBe(-2)
    expect(roundEven(2.4)).toBe(2)
  })

  it('a cylinder: radius, heights from DownZ below to UpZ above, u around, normal out', () => {
    const d: WallDims = { family: 'cylinder', a: 4, b: 0, up: 2.5, down: 0.5 }
    const bottom = wallVertex([0, 0, 0], d)
    expect(bottom.pos[0]).toBeCloseTo(4)
    expect(bottom.pos[1]).toBeCloseTo(-0.5)
    expect(bottom.pos[2]).toBeCloseTo(0)
    expect(bottom.u).toBe(0)
    expect(bottom.kothW).toBe(4)
    const top = wallVertex([0, 0.25, 1], d)
    expect(top.pos[1]).toBeCloseTo(2.5)
    // a quarter turn counter-clockwise in Halo axes: Halo +y, three -z
    expect(top.pos[2]).toBeCloseTo(-4)
    expect(top.normal[2]).toBeCloseTo(-1)
  })

  it('a box: u runs on along its perimeter, side after side, and its koth_w keeps the cylinder tile density', () => {
    const d: WallDims = { family: 'box', a: 3, b: 1, up: 2, down: 1 }
    const perimeter = 4 * (3 + 1)
    expect(wallVertex([0, 1, 0], d).u).toBeCloseTo(6 / perimeter)
    expect(wallVertex([1, 0, 0], d).u).toBeCloseTo(6 / perimeter)
    expect(wallVertex([1, 1, 0], d).u).toBeCloseTo(8 / perimeter)
    expect(wallVertex([3, 1, 0], d).u).toBeCloseTo(1)
    for (let s = 0; s < 4; s++) {
      const mid = wallVertex([s, 0.5, 0], d)
      expect(mid.pos[0] * mid.normal[0] + mid.pos[2] * mid.normal[2]).toBeGreaterThan(0)
    }
    expect(kothWOf(d)).toBeCloseTo(perimeter / (2 * Math.PI))
    // tiles per unit around: the box's U over its perimeter, the cylinder's over its circumference
    expect(kothU(1, kothWOf(d)) / perimeter).toBeCloseTo(kothU(1, 4) / (2 * Math.PI * 4), 1)
  })

  it('every triangle faces out (front faces are the outside)', () => {
    for (const family of ['cylinder', 'box'] as const) {
      const d: WallDims = family === 'cylinder' ? { family, a: 3, b: 0, up: 2, down: 1 } : { family, a: 2, b: 1, up: 2, down: 1 }
      const g = zoneWallGeometry(family)
      const wall = g.getAttribute('aWall')
      const index = g.getIndex()!
      for (let i = 0; i < index.count; i += 3) {
        const v = [0, 1, 2].map((k) => wallVertex([wall.getX(index.getX(i + k)), wall.getY(index.getX(i + k)), wall.getZ(index.getX(i + k))], d))
        const p = v.map((x) => new THREE.Vector3(...x.pos))
        const n = new THREE.Vector3().crossVectors(p[1].clone().sub(p[0]), p[2].clone().sub(p[0]))
        const out = new THREE.Vector3(...v[0].normal).add(new THREE.Vector3(...v[1].normal)).add(new THREE.Vector3(...v[2].normal))
        expect(n.dot(out)).toBeGreaterThan(0)
      }
    }
  })
})

describe('the pixel (CPU reference of the program)', () => {
  const flat: WallTexels = { patR: 0, patG: 0, scan: 1, dissolve: 1, band: 0, band2: 0, dd: null, nDotV: 1 }
  const red: [number, number, number] = [1, 0, 0]

  it('the ground line: the depth term where the wall meets the scene, none without a snapshot', () => {
    const at = zoneWallPixel(CYLINDER_WALL_LAW, 0.5, { ...flat, dd: 0 }, red, 0)
    // glow = DepthIntensity + DepthIntensityBase at dd 0 (vfade 1 mid-wall), times neutralteam
    expect(at.rgb[0]).toBeCloseTo(13 * 0.27889434, 4)
    const far = zoneWallPixel(CYLINDER_WALL_LAW, 0.5, { ...flat, dd: 0.5 }, red, 0)
    expect(far.rgb[0]).toBeLessThan(0.3)
    expect(zoneWallPixel(CYLINDER_WALL_LAW, 0.5, flat, red, 0).rgb[0]).toBe(0)
  })

  it('the pattern: band_i pat.r + pat.g, scan-modulated and times opacity, in the team color at capturing_cap 1', () => {
    const p = zoneWallPixel(CYLINDER_WALL_LAW, 0.5, { ...flat, patR: 1, patG: 0.5 }, red, 1)
    // (20 + 0.5) x lerp(1, 1, 0.5) x 0.3, all in red
    expect(p.rgb[0]).toBeCloseTo(20.5 * 0.3, 4)
    expect(p.rgb[1]).toBe(0)
  })

  it('the dissolve held at edgestep 0.17: a dark dissolve texel is mid-wipe and glows', () => {
    const p = zoneWallPixel(CYLINDER_WALL_LAW, 0.5, { ...flat, patG: 1, dissolve: 0 }, red, 1)
    const m0 = (0.3 - 1.3 * 0.17) / 0.1
    const m = m0 * m0 * (3 - 2 * m0)
    const eg = m * (1 - m)
    expect(p.rgb[0]).toBeCloseTo(0.3 * (1 + 50 * eg * eg) * m, 4)
  })

  it('alpha: (drk_adjust + blk_adjust band2) vfade, clamped to 1; nothing at the very bottom or top', () => {
    expect(zoneWallPixel(CYLINDER_WALL_LAW, 0.5, { ...flat, band2: 0.2 }, red, 0).a).toBeCloseTo(0.5)
    expect(zoneWallPixel(CYLINDER_WALL_LAW, 0.5, { ...flat, band2: 1 }, red, 0).a).toBe(1)
    expect(zoneWallPixel(CYLINDER_WALL_LAW, 0, { ...flat, band2: 1 }, red, 0).a).toBeCloseTo(0)
    expect(zoneWallPixel(CYLINDER_WALL_LAW, 1, { ...flat, band2: 1 }, red, 0).a).toBeCloseTo(0)
  })

  it('the rim: the cylinder lights its grazing edge, the box has none (edge_in 0, edge_pow 0: no NaN)', () => {
    const grazing = { ...flat, nDotV: 0 }
    expect(zoneWallPixel(CYLINDER_WALL_LAW, 0.5, grazing, red, 1).rgb[0]).toBeCloseTo(10 * 0.3, 4)
    const box = zoneWallPixel(BOX_WALL_LAW, 0.5, grazing, red, 1)
    expect(box.rgb[0]).toBe(0)
    expect(Number.isNaN(box.rgb[0])).toBe(false)
  })
})

describe('zone-wall.json', () => {
  it('keeps the four textures with their curve, refuses an index missing one', () => {
    const textures = {
      pattern_tex: { file: 'ZoneWall-pattern.png', srgb: true },
      dissolvetex: { file: 'ZoneWall-dissolve.png', srgb: true },
      scan_t: { file: 'ZoneWall-scan.png', srgb: false },
      band_tex: { file: 'ZoneWall-band.png', srgb: true },
    }
    const ix = parseZoneWallIndex({ textures })
    expect(ix?.pattern_tex).toEqual({ file: 'ZoneWall-pattern.png', srgb: true })
    expect(ix?.scan_t.srgb).toBe(false)
    const { scan_t: _, ...three } = textures
    expect(parseZoneWallIndex({ textures: three })).toBeNull()
    expect(parseZoneWallIndex({ textures: { ...textures, band_tex: { file: '../x.png' } } })).toBeNull()
    expect(parseZoneWallIndex(null)).toBeNull()
  })
})

describe('ZoneWalls', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('is made at load: in the scene, warmed, drawn after the opaque scene with premultiplied blending', () => {
    const parent = new THREE.Group()
    const snapshot = new WaterSnapshot()
    const walls = new ZoneWalls(parent, snapshot)
    for (const mesh of walls.meshes) {
      expect(mesh.parent).toBe(parent)
      expect(warmDrawn.has(mesh)).toBe(true)
      expect(mesh.count).toBe(0)
      const m = mesh.material
      expect(m.transparent && !m.depthWrite).toBe(true)
      expect(m.side).toBe(THREE.DoubleSide)
      expect(m.forceSinglePass).toBe(true)
      expect([m.blending, m.blendSrc, m.blendDst]).toEqual([THREE.CustomBlending, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor])
      expect(m.uniforms.uWaterSnap).toBe(snapshot.uniforms.uWaterSnap)
      expect(m.uniforms.uWaterDepth).toBe(snapshot.uniforms.uWaterDepth)
    }
    expect(walls.meshes[0].material.customProgramCacheKey()).toBe(walls.meshes[1].material.customProgramCacheKey())
    walls.dispose()
  })

  it('draws a hill only once its textures have arrived, at its own origin with its heights and team', () => {
    const parent = new THREE.Group()
    const walls = new ZoneWalls(parent, new WaterSnapshot())
    walls.begin()
    walls.add(hill(), new THREE.Color(1, 0, 0), 1)
    walls.end(12)
    expect(walls.meshes[0].count).toBe(0)
    for (const mesh of walls.meshes) {
      const u = mesh.material.uniforms
      for (const k of ['uPattern', 'uDissolve', 'uScan', 'uBand']) (u[k].value as THREE.Texture).image = {}
    }
    walls.begin()
    walls.add(hill(), new THREE.Color(1, 0, 0), 1)
    walls.add(hill({ family: 'box', halfX: 2, halfY: 1, fwd: { x: 0, y: 1 } }), new THREE.Color(0, 0, 1), 0)
    walls.add(hill({ upZ: 0, downZ: 0 }), new THREE.Color(1, 0, 0), 1) // no height: not drawn
    walls.end(12)
    const [cyl, box] = walls.meshes
    expect(cyl.count).toBe(1)
    expect(box.count).toBe(1)
    expect(cyl.material.uniforms.uTime.value).toBe(12)
    const m = new THREE.Matrix4()
    cyl.getMatrixAt(0, m)
    expect(new THREE.Vector3().setFromMatrixPosition(m).toArray()).toEqual([10, 3, -20])
    const dims = cyl.geometry.getAttribute('aDims')
    expect([dims.getX(0), dims.getZ(0), dims.getW(0)]).toEqual([4, 2.5, 0.5])
    const team = cyl.geometry.getAttribute('aTeam')
    expect([team.getX(0), team.getW(0)]).toEqual([1, 1])
    expect(box.geometry.getAttribute('aTeam').getW(0)).toBe(0)
    walls.dispose()
  })

  it('prepare: one snapshot probe in the scene, the index read once, the probe released at dispose', async () => {
    const parent = new THREE.Group()
    const snapshot = new WaterSnapshot()
    const walls = new ZoneWalls(parent, snapshot)
    const fetchJson = vi.fn(async () => ({
      textures: Object.fromEntries(['pattern_tex', 'dissolvetex', 'scan_t', 'band_tex'].map((r) => [r, { file: `${r}.png`, srgb: r !== 'scan_t' }])),
    }))
    await Promise.all([walls.prepare(fetchJson), walls.prepare(fetchJson)])
    expect(fetchJson).toHaveBeenCalledTimes(1)
    const probes = parent.children.filter((c) => c.name === 'zone-wall-snapshot-probe')
    expect(probes).toHaveLength(1)
    const u = walls.meshes[0].material.uniforms
    expect((u.uPattern.value as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace)
    expect((u.uScan.value as THREE.Texture).colorSpace).toBe(THREE.NoColorSpace)
    expect((u.uBand.value as THREE.Texture).wrapS).toBe(THREE.RepeatWrapping)
    expect(walls.meshes[1].material.uniforms.uDissolve.value).toBe(u.uDissolve.value)
    snapshot.uniforms.uWaterSnap.value = 1
    walls.dispose()
    expect(snapshot.uniforms.uWaterSnap.value).toBe(0)
    expect(parent.children).toHaveLength(0)
  })
})
