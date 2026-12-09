// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { Coat, CoatPaint } from './armorCoat3d'
import { neutralPaint, type CoatingSwatch } from './armorCoating3d'
import { packPaint } from './armorMaterial3d'
import {
  createHologramMaterial, drawHolograms, ENERGY_INTENSITY, energize, energyCopy, energyTintOf,
  hologramExposureMult, isEnergized, isEnergyField, isHologram, tickHologram, type HologramExtras,
} from './energyField3d'
import { darkMetalFallback, DARK_GLASS } from './fallbackMetal3d'

/** The Energy Sword's blade as the library writes it (`mat_e134dc33`): alpha blended, untextured, tint 0.6 0.8 1 at 0.25. */
function blade(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.6, 0.8, 1), transparent: true, opacity: 0.25 })
  m.userData = { connu: true, melange: 3, shader: 1273268522 }
  return m
}

function swatch(top: [number, number, number], emissive: number): CoatingSwatch {
  return {
    index: 0, gradient_scale: [1, 1], roughness: 4, roughness_white: 1, roughness_black: 1, metallic: 0, emissive,
    top, mid: top, bot: top, scratch_color: [0, 0, 0], scratch_roughness: 0, scratch_metallic: 0,
  }
}

function coatPaint(zones: (CoatingSwatch | null)[]): CoatPaint {
  const p = neutralPaint()
  zones.forEach((z, k) => { p.zones[k] = z })
  return { maps: { asg: null, mask0: null, mask1: null }, paint: packPaint(p, () => undefined, () => {}), gradients: { value: new THREE.Texture() } }
}

describe('isEnergyField', () => {
  it('recognizes the sword blade, not glass, opaque or painted surfaces', () => {
    expect(isEnergyField(blade())).toBe(true)
    const glass = blade()
    glass.userData.vitre = true
    expect(isEnergyField(glass)).toBe(false)
    const opaque = blade()
    opaque.transparent = false
    expect(isEnergyField(opaque)).toBe(false)
    const additive = blade()
    additive.userData.melange = 1
    expect(isEnergyField(additive)).toBe(false)
    const painted = blade()
    painted.userData.surfaceBrute = { asg: 0 }
    expect(isEnergyField(painted)).toBe(false)
  })
})

describe('darkMetalFallback on an energy field', () => {
  it('draws the blade as a self-lit additive field of its tint, not dark glass, once', () => {
    const m = blade()
    expect(darkMetalFallback(m)).toBe(true)
    expect(isEnergized(m)).toBe(true)
    expect([m.color.r, m.color.g, m.color.b]).toEqual([0, 0, 0])
    expect([m.emissive.r, m.emissive.g, m.emissive.b]).toEqual([0.6, 0.8, 1].map((v) => expect.closeTo(v, 5)))
    expect(m.emissiveIntensity).toBe(ENERGY_INTENSITY)
    expect(m.blending).toBe(THREE.AdditiveBlending)
    expect(m.transparent).toBe(true)
    expect(m.opacity).toBe(0.25)
    expect(m.depthWrite).toBe(false)
    // A second pass (models are prepared more than once) leaves it lit.
    expect(darkMetalFallback(m)).toBe(false)
    expect(energize(m)).toBe(false)
    expect(m.emissive.g).toBeCloseTo(0.8)
  })

  it('still turns a scope glass into dark glass', () => {
    const glass = blade()
    glass.userData.vitre = true
    expect(darkMetalFallback(glass)).toBe(true)
    expect(isEnergized(glass)).toBe(false)
    expect(glass.color.r).toBeCloseTo(DARK_GLASS.r)
    expect(glass.transparent).toBe(false)
  })
})

describe('energyTintOf', () => {
  it('takes the brightest lit emissive swatch of the filtered materials', () => {
    const hilt = new THREE.MeshStandardMaterial()
    hilt.userData.rigWeapon = true
    const arm = new THREE.MeshStandardMaterial()
    const coat: Coat = new Map([
      // The sword's default style: gray metal base, blue emissive 46ec02bd at 16.
      [hilt, coatPaint([swatch([0.16, 0.16, 0.16], 0), null, null, swatch([0, 0.3714, 1], 16)])],
      [arm, coatPaint([swatch([1, 0, 0], 40)])],
    ])
    expect(energyTintOf(coat, (m) => !!m.userData.rigWeapon)).toEqual({ color: [0, expect.closeTo(0.3714, 4), 1], intensity: 16 })
    expect(energyTintOf(coat)?.intensity).toBe(40)
    expect(energyTintOf(new Map([[hilt, coatPaint([swatch([0.2, 0.2, 0.2], 0)])]]))).toBeNull()
  })
})

describe('energyCopy', () => {
  it('lights a copy in the weapon tint and leaves the source as loaded', () => {
    const m = blade()
    energize(m)
    const c = energyCopy(m, { color: [0, 0.37, 1], intensity: 16 })
    expect(c).not.toBe(m)
    expect([c.emissive.r, c.emissive.g, c.emissive.b]).toEqual([0, expect.closeTo(0.37, 5), 1])
    expect(c.emissiveIntensity).toBe(16)
    expect(c.blending).toBe(THREE.AdditiveBlending)
    expect(m.emissive.g).toBeCloseTo(0.8)
  })
})

/** hologram: a minimal, complete `extras.hologram` (himap `hologramExtras`): a readable shape and palette. */
function hologram(extra: Partial<HologramExtras> = {}): HologramExtras {
  return { textures: { texAlpha: 0, palette: 1 }, values: { base: 1.25, edge: 0.1, emissive: 30 }, ...extra }
}

/** A blade whose GLB also carries the real Hologram material. */
function hologramBlade(extra: Partial<HologramExtras> = {}): THREE.MeshStandardMaterial {
  const m = blade()
  m.userData.hologram = hologram(extra)
  return m
}

describe('isHologram', () => {
  it('recognizes an energy field whose GLB also carries extras.hologram', () => {
    expect(isHologram(hologramBlade())).toBe(true)
    expect(isHologram(blade())).toBe(false) // no hologram extras: the flat-fill fallback stays
    const glass = hologramBlade()
    glass.userData.vitre = true
    expect(isHologram(glass)).toBe(false) // isEnergyField's own exclusions still apply
  })
})

describe('hologramExposureMult', () => {
  it('ported from infinite-library viewer3d.js: 0 without noon/midnight exposures (no day/night mix)', () => {
    expect(hologramExposureMult({}, 0.5)).toBe(0)
    expect(hologramExposureMult(undefined, 0.5)).toBe(0)
  })

  it('interpolates between the noon and midnight multipliers across the two exposures', () => {
    const values = { noonExposure: -1, midnightExposure: 1, noonExposureMult: 1, midnightExposureMult: 0.2 }
    // e = 0.5 maps to x = -1 (sat(0) * 2.25 - 1 = -1): exactly the noon exposure, s = 0.
    expect(hologramExposureMult(values, 0.5)).toBeCloseTo(1, 5)
    // e = 2 saturates x to 1.25 (sat(1) * 2.25 - 1): past the midnight exposure, s clamps to 1.
    expect(hologramExposureMult(values, 2)).toBeCloseTo(0.2, 5)
  })
})

describe('createHologramMaterial', () => {
  it('is null for an energy field without hologram extras (the flat-fill fallback stays)', () => {
    expect(createHologramMaterial(blade(), null)).toBeNull()
  })

  it('builds an unlit, double-sided MeshBasicMaterial carrying the hologram uniforms', () => {
    const source = hologramBlade({ additive: false })
    const m = createHologramMaterial(source, null)
    expect(m).not.toBeNull()
    expect(m).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(m!.transparent).toBe(true)
    expect(m!.depthWrite).toBe(false)
    expect(m!.side).toBe(THREE.DoubleSide)
    expect(m!.blending).toBe(THREE.NormalBlending)
    expect(m!.userData.energy).toBe(true)
    expect(m!.userData.hologramUniforms).toBeDefined()
    // Every value the shader reads is present (0 for one the extras lack), not only the ones given.
    expect(m!.userData.hologramUniforms.holoV_base.value).toBeCloseTo(1.25)
    expect(m!.userData.hologramUniforms.holoV_tex01Power.value).toBe(0)
  })

  it('draws additive when the Hologram material\'s own blend is', () => {
    const m = createHologramMaterial(hologramBlade({ additive: true }), null)
    expect(m!.blending).toBe(THREE.AdditiveBlending)
  })
})

describe('tickHologram', () => {
  it('advances holoTime and a scroll, and is inert on a material with no hologram uniforms', () => {
    const scrolls: HologramExtras['scrolls'] = [{ target: 'fade', component: -1, from: 0, to: 1, frequency: 1 }]
    const m = createHologramMaterial(hologramBlade({ scrolls }), null)!
    tickHologram(m, 0.25)
    expect(m.userData.hologramUniforms.holoTime.value).toBe(0.25)
    expect(m.userData.hologramUniforms.holoV_fade.value).toBeCloseTo(0.25, 5)
    expect(() => tickHologram(blade(), 1)).not.toThrow()
  })
})

describe('drawHolograms', () => {
  it('swaps a hologram blade mesh in place and leaves a plain mesh alone', () => {
    const scene = new THREE.Group()
    const holoMesh = new THREE.Mesh(new THREE.BufferGeometry(), hologramBlade())
    const plainMesh = new THREE.Mesh(new THREE.BufferGeometry(), blade())
    scene.add(holoMesh, plainMesh)
    drawHolograms(scene, null)
    expect(holoMesh.material).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(plainMesh.material).toBeInstanceOf(THREE.MeshStandardMaterial)
    // The team outline skips the blade: its geometry is the quads, not the cutout.
    expect(holoMesh.userData.noOutline).toBe(true)
    expect(plainMesh.userData.noOutline).toBeUndefined()
    // A frame tick runs through the swapped mesh's own onBeforeRender, not the plain one's.
    expect(holoMesh.onBeforeRender).not.toBe(THREE.Object3D.prototype.onBeforeRender)
    expect(plainMesh.onBeforeRender).toBe(THREE.Object3D.prototype.onBeforeRender)
  })
})
