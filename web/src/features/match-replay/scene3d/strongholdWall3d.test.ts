// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ObjectiveElementReady } from '../layers/objectivesLayer'
import { viewPvExposure } from './autoExposure3d'
import { warmDrawn } from './compileReady3d'
import {
  BOX_STRONGHOLD_LAW,
  camExpOf,
  CYLINDER_STRONGHOLD_LAW,
  parseStrongholdWallIndex,
  strongholdStripeUv,
  strongholdU,
  strongholdUMask,
  strongholdWallPixel,
  StrongholdWalls,
  timeFunction,
  type StrongholdTexels,
  type StrongholdWallInputs,
} from './strongholdWall3d'
import { WaterSnapshot } from './water3d'

const zone = (over: Partial<ObjectiveElementReady> = {}): ObjectiveElementReady => ({
  role: 'zone', team: -1, x: 10, y: 20, z: 3, kind: 'zone', family: 'cylinder',
  halfX: 0, halfY: 0, radius: 4, fwd: { x: 1, y: 0 }, upZ: 2.5, downZ: 0.5, typeId: 1818458590, ...over,
})

const RED: [number, number, number] = [1, 0, 0]
const BLUE: [number, number, number] = [0, 0, 1]
const NEUTRAL_STATE: StrongholdWallInputs = { team: RED, opposing: BLUE, neutralCapturing: 0, capturingCaptured: 0, capturedContested: 0 }
const texels = (over: Partial<StrongholdTexels> = {}): StrongholdTexels => ({ atop: 0, b: 1, dissolve: 0.5, wp1: 0, wp2: 0, w1: 1, w2: 0, dd: null, ...over })
const N = CYLINDER_STRONGHOLD_LAW.neutral

describe('the Strongholds wall law', () => {
  it('camExp follows the game pvExposure between noon and midnight, 1 with no exposure (BLOCKED)', () => {
    const law = CYLINDER_STRONGHOLD_LAW
    expect(camExpOf(law, Number.NaN)).toBe(1)
    // pvExposure 1: sat(0.5 x 2/3) 2.25 - 1 = -0.25, t = (-0.25 + 1.75) / 3.75 = 0.4.
    expect(camExpOf(law, 1)).toBeCloseTo(1.2 + (0.025 - 1.2) * 0.4, 6)
    expect(camExpOf(law, 0.1)).toBeCloseTo(1.2 + (0.025 - 1.2) * 0.2, 6)
    expect(camExpOf(law, 16)).toBeCloseTo(1.2 + (0.025 - 1.2) * 0.8, 6)
  })

  it('wpint and intensity_both pulse once a second over their ranges', () => {
    expect(timeFunction(CYLINDER_STRONGHOLD_LAW.wpint, 0)).toBeCloseTo(2, 9)
    expect(timeFunction(CYLINDER_STRONGHOLD_LAW.wpint, 0.5)).toBeCloseTo(1, 9)
    expect(timeFunction(CYLINDER_STRONGHOLD_LAW.wpint, 3.25)).toBeCloseTo(1.5, 9)
    expect(timeFunction(CYLINDER_STRONGHOLD_LAW.intensityBoth, 1)).toBeCloseTo(8, 9)
  })

  it('the box is the cylinder without the u mask, int_top 8', () => {
    expect(BOX_STRONGHOLD_LAW.mask).toBeNull()
    expect(BOX_STRONGHOLD_LAW.intTop).toBe(8)
    expect({ ...BOX_STRONGHOLD_LAW, mask: CYLINDER_STRONGHOLD_LAW.mask, intTop: 1 }).toEqual(CYLINDER_STRONGHOLD_LAW)
  })

  it("the cylinder's mask projects along L.x on the faces looking along +-Y (u 0 and 0.5) and along L.y on +-X", () => {
    const mask = CYLINDER_STRONGHOLD_LAW.mask!
    // Plan t 0.25 is Halo +Y, t 0 Halo +X.
    expect(strongholdU(0.25)).toBe(0)
    expect(strongholdUMask(mask, strongholdU(0.25))).toBe(1)
    expect(strongholdUMask(mask, strongholdU(0.75))).toBe(1)
    expect(strongholdUMask(mask, strongholdU(0))).toBe(0)
    expect(strongholdUMask(mask, strongholdU(0.5))).toBe(0)
  })

  it('the stripes rise with time at scroll_speed x worlduvtexscale (0.15 u/s)', () => {
    const law = CYLINDER_STRONGHOLD_LAW
    const at = (lz: number, t: number) => strongholdStripeUv(law, [0.3, -0.2, lz], t)
    // L is over worlduvtexscale: 0.25 of L a second is 0.15 world units a second.
    expect(at(0.1 + 0.25 * 2, 5 + 2).v).toBeCloseTo(at(0.1, 5).v, 9)
    expect(at(0, 0)).toEqual({ u1: -0.2, u2: 0.7, v: 0.5 })
  })
})

describe('strongholdWallPixel', () => {
  it('neutral: the grey neutralteam x B, its alpha the color sum', () => {
    const p = strongholdWallPixel(CYLINDER_STRONGHOLD_LAW, texels(), NEUTRAL_STATE, 1, 0, 1)
    for (let i = 0; i < 3; i++) expect(p.rgb[i]).toBeCloseTo(N[i] * 1.25, 6)
    expect(p.a).toBeCloseTo(1.25 * (N[0] + N[1] + N[2]), 6)
    for (let i = 0; i < 3; i++) expect(p.add[i]).toBeCloseTo(p.rgb[i] * p.a, 6)
  })

  it('captured: neutralteam x B x the owner; contested: B x the opposing team', () => {
    const owned = strongholdWallPixel(CYLINDER_STRONGHOLD_LAW, texels(), { ...NEUTRAL_STATE, neutralCapturing: 1, capturingCaptured: 1 }, 1, 0, 1)
    expect(owned.rgb[0]).toBeCloseTo(N[0] * 1.25, 6)
    expect(owned.rgb[1]).toBe(0)
    const capturing = strongholdWallPixel(CYLINDER_STRONGHOLD_LAW, texels(), { ...NEUTRAL_STATE, neutralCapturing: 1 }, 1, 0, 1)
    expect(capturing.rgb).toEqual([1, 0, 0]) // sat(1.25)
    const contested = strongholdWallPixel(CYLINDER_STRONGHOLD_LAW, texels(), { ...NEUTRAL_STATE, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 1 }, 1, 0, 1)
    expect(contested.rgb).toEqual([0, 0, 1])
  })

  it('fades with B up the wall and adds the stripes through wpint', () => {
    const law = CYLINDER_STRONGHOLD_LAW
    expect(strongholdWallPixel(law, texels({ b: 0 }), NEUTRAL_STATE, 1, 0, 1).add).toEqual([0, 0, 0])
    const plain = strongholdWallPixel(law, texels({ b: 0.2 }), NEUTRAL_STATE, 2, 0, 1)
    const striped = strongholdWallPixel(law, texels({ b: 0.2, wp1: 1 }), NEUTRAL_STATE, 2, 0, 1)
    // W = 1.25 + 0.5 x 1 x 2 = 2.25 against 1.25.
    expect(striped.rgb[0] / plain.rgb[0]).toBeCloseTo(2.25 / 1.25, 6)
  })

  it('the ground line: the depth glow lifts alpha where the wall meets geometry', () => {
    const law = CYLINDER_STRONGHOLD_LAW
    const touching = strongholdWallPixel(law, texels({ b: 0, dd: 0 }), NEUTRAL_STATE, 1, 0, 1)
    expect(touching.a).toBeCloseTo(law.depthIntensity + law.depthIntensityBase, 6)
    expect(strongholdWallPixel(law, texels({ b: 0, dd: 10 }), NEUTRAL_STATE, 1, 0, 1).a).toBeCloseTo(0, 6)
  })

  it('edgestep 0 keeps every dissolve texel (m 1, no edge glow), and camExp scales color and alpha', () => {
    const law = CYLINDER_STRONGHOLD_LAW
    const a = strongholdWallPixel(law, texels({ dissolve: 0 }), NEUTRAL_STATE, 1, 0, 1)
    const b = strongholdWallPixel(law, texels({ dissolve: 1 }), NEUTRAL_STATE, 1, 0, 1)
    expect(a).toEqual(b)
    const dim = strongholdWallPixel(law, texels(), NEUTRAL_STATE, 1, 0, 0.5)
    expect(dim.rgb[0]).toBeCloseTo(a.rgb[0] * 0.5, 6)
    expect(dim.a).toBeCloseTo(a.a * 0.5, 6)
  })

  it('Atop is sampled: a non-zero top border adds int_top (8 on the box)', () => {
    const cyl = strongholdWallPixel(CYLINDER_STRONGHOLD_LAW, texels({ b: 0.5, atop: 0.5 }), NEUTRAL_STATE, 1, 0, 1)
    const box = strongholdWallPixel(BOX_STRONGHOLD_LAW, texels({ b: 0.5, atop: 0.5 }), NEUTRAL_STATE, 1, 0, 1)
    expect(box.a / cyl.a).toBeCloseTo((0.5 + 8 * 0.5) / (0.5 + 0.5), 6)
  })
})

describe('parseStrongholdWallIndex', () => {
  const textures = { boundrymask: { file: 'b.png', srgb: true }, dissolvetex: { file: 'd.png', srgb: true }, worldpatterntex: { file: 'w.png' } }
  it('reads the three textures, null when one is missing or a path escapes the folder', () => {
    expect(parseStrongholdWallIndex({ textures })?.worldpatterntex).toEqual({ file: 'w.png', srgb: false })
    const { dissolvetex: _, ...two } = textures
    expect(parseStrongholdWallIndex({ textures: two })).toBeNull()
    expect(parseStrongholdWallIndex({ textures: { ...textures, boundrymask: { file: '../b.png' } } })).toBeNull()
    expect(parseStrongholdWallIndex(null)).toBeNull()
  })
})

describe('StrongholdWalls', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    viewPvExposure.value = Number.NaN
  })

  it('is made at load: in the scene, warmed, additive (One, One) after the opaque scene', () => {
    const parent = new THREE.Group()
    const snapshot = new WaterSnapshot()
    const walls = new StrongholdWalls(parent, snapshot)
    for (const mesh of walls.meshes) {
      expect(mesh.parent).toBe(parent)
      expect(warmDrawn.has(mesh)).toBe(true)
      expect(mesh.count).toBe(0)
      const m = mesh.material
      expect(m.transparent && !m.depthWrite).toBe(true)
      expect(m.forceSinglePass).toBe(true)
      expect([m.blending, m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha]).toEqual([THREE.CustomBlending, THREE.OneFactor, THREE.OneFactor, THREE.ZeroFactor, THREE.OneFactor])
      expect(m.uniforms.uWaterDepth).toBe(snapshot.uniforms.uWaterDepth)
    }
    expect(walls.meshes[1].material.uniforms.uBox.value).toBe(1)
    walls.dispose()
  })

  it('draws once its textures have arrived, with its state per instance, its time functions and camExp', () => {
    const parent = new THREE.Group()
    const walls = new StrongholdWalls(parent, new WaterSnapshot())
    const s: StrongholdWallInputs = { team: RED, opposing: BLUE, neutralCapturing: 1, capturingCaptured: 1, capturedContested: 1 }
    walls.begin()
    walls.add(zone(), s)
    walls.end(0.5)
    expect(walls.meshes[0].count).toBe(0)
    for (const mesh of walls.meshes) {
      const u = mesh.material.uniforms
      for (const k of ['uBoundary', 'uDissolve', 'uPattern']) (u[k].value as THREE.Texture).image = {}
    }
    viewPvExposure.value = 1
    walls.begin()
    walls.add(zone(), s)
    walls.add(zone({ family: 'box', halfX: 2, halfY: 1 }), NEUTRAL_STATE)
    walls.add(zone({ upZ: 0, downZ: 0 }), s) // no height: not drawn
    walls.end(0.5)
    const [cyl, box] = walls.meshes
    expect([cyl.count, box.count]).toEqual([1, 1])
    const u = cyl.material.uniforms
    expect(u.uTime.value).toBe(0.5)
    expect(u.uWpint.value).toBeCloseTo(1, 9)
    expect(u.uCamExp.value).toBeCloseTo(camExpOf(CYLINDER_STRONGHOLD_LAW, 1), 9)
    const m = new THREE.Matrix4()
    cyl.getMatrixAt(0, m)
    expect(new THREE.Vector3().setFromMatrixPosition(m).toArray()).toEqual([10, 3, -20])
    const a = cyl.geometry.getAttribute('aTeamA')
    const b = cyl.geometry.getAttribute('aTeamB')
    const stage = cyl.geometry.getAttribute('aStage')
    expect([a.getX(0), a.getW(0), b.getZ(0), b.getW(0), stage.getX(0)]).toEqual([1, 1, 1, 1, 1])
    expect(box.geometry.getAttribute('aTeamA').getW(0)).toBe(0)
    walls.dispose()
  })

  it('prepare: one snapshot probe, the index read once, sRGB as the index says', async () => {
    const parent = new THREE.Group()
    const snapshot = new WaterSnapshot()
    const walls = new StrongholdWalls(parent, snapshot)
    const fetchJson = vi.fn(async () => ({
      textures: Object.fromEntries(['boundrymask', 'dissolvetex', 'worldpatterntex'].map((r) => [r, { file: `${r}.png`, srgb: r !== 'dissolvetex' }])),
    }))
    await Promise.all([walls.prepare(fetchJson), walls.prepare(fetchJson)])
    expect(fetchJson).toHaveBeenCalledTimes(1)
    expect(parent.children.filter((c) => c.name === 'stronghold-wall-snapshot-probe')).toHaveLength(1)
    const u = walls.meshes[0].material.uniforms
    expect((u.uBoundary.value as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace)
    expect((u.uDissolve.value as THREE.Texture).colorSpace).toBe(THREE.NoColorSpace)
    expect(walls.meshes[1].material.uniforms.uPattern.value).toBe(u.uPattern.value)
    walls.dispose()
    expect(parent.children).toHaveLength(0)
  })
})
