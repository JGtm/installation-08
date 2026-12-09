// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { DARK_GLASS, DARK_METAL, darkMetalFallback, hideUnlitAdditive } from './fallbackMetal3d'
import { MELANGE_ADDITIVE } from './selfLit3d'

describe('darkMetalFallback', () => {
  it('gives dark metal to an untextured material', () => {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 1, 1), metalness: 0, roughness: 1 })
    expect(darkMetalFallback(m)).toBe(true)
    expect(m.color.r).toBeCloseTo(DARK_METAL.r)
    expect(m.metalness).toBe(DARK_METAL.metalness)
    expect(m.roughness).toBe(DARK_METAL.roughness)
  })

  it('gives opaque dark glass to an untextured translucent material', () => {
    const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 })
    expect(darkMetalFallback(glass)).toBe(true)
    expect(glass.color.r).toBeCloseTo(DARK_GLASS.r)
    expect(glass.roughness).toBe(DARK_GLASS.roughness)
    expect(glass.transparent).toBe(false)
    expect(glass.opacity).toBe(1)
  })

  it('hides an additive material with neither light nor texture instead of drawing an opaque pane', () => {
    // The Stalker Rifle's heat meter (shader d9598f59) as its rig GLB writes it: additive, the
    // see-through placeholder color, no emissive and no texture.
    const meter = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.6, 0.8, 1), transparent: true, opacity: 0.25, depthWrite: false })
    meter.userData = { melange: MELANGE_ADDITIVE, shader: 0xd9598f59 }
    expect(darkMetalFallback(meter)).toBe(true)
    expect(meter.visible).toBe(false)
    expect(meter.transparent).toBe(true) // never made opaque
    expect(meter.color.r).toBeCloseTo(0.6)
  })

  it('keeps dark glass for an untextured translucent material of another blend, and light for an additive one that emits', () => {
    const alpha = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 })
    alpha.userData = { melange: 5 }
    expect(darkMetalFallback(alpha)).toBe(true)
    expect(alpha.visible).toBe(true)
    expect(alpha.color.r).toBeCloseTo(DARK_GLASS.r)
    const strip = new THREE.MeshStandardMaterial({ transparent: true, emissive: new THREE.Color(1, 0, 1), emissiveIntensity: 3 })
    strip.userData = { melange: MELANGE_ADDITIVE }
    expect(darkMetalFallback(strip)).toBe(true)
    expect(strip.visible).toBe(true)
    expect(strip.blending).toBe(THREE.AdditiveBlending)
    expect(hideUnlitAdditive(strip)).toBe(false)
  })

  it('leaves a textured material alone', () => {
    const textured = new THREE.MeshStandardMaterial({ map: new THREE.Texture() })
    expect(darkMetalFallback(textured)).toBe(false)
    expect(textured.color.r).toBe(1)
    expect(darkMetalFallback(new THREE.MeshBasicMaterial())).toBe(false)
  })

  it('draws an untextured self-lit material as light only, not dark metal', () => {
    const light = new THREE.MeshStandardMaterial({ emissive: new THREE.Color(0, 1, 0), emissiveIntensity: 2 })
    expect(darkMetalFallback(light)).toBe(true)
    expect(light.color.getHex()).toBe(0)
    expect(light.emissive.g).toBe(1)
    expect(light.emissiveIntensity).toBe(2)
  })
})
