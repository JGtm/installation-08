// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { creerCiel, forgeSkyColorOf, levelSkyLight, lireCiel, setSkyCubeDrawn, skyBackgroundOf, skyCubeOf, sunIntensityOf } from './ciel3d'

it('selects a valid Forge sky light only when enabled', () => {
  const color = forgeSkyColorOf({ ciel: { forge: { color: [0.5, 0.90625, 1], field23: 1, field27: 1 } } })
  expect(levelSkyLight(true, color)).toEqual([0.5, 0.90625, 1])
  expect(levelSkyLight(false, color)).toBeNull()
  expect(levelSkyLight(true, forgeSkyColorOf({}))).toBeNull()
  expect(forgeSkyColorOf({ ciel: { forge: { color: [1, 'bad', 0] } } })).toBeNull()
})

describe('skyCubeOf', () => {
  it('is off by default: the page does not read the level sky cube', () => {
    expect(skyCubeOf({ ciel: { cubemap: { bufferView: 42, size: 256, format: 'rgba16f', max: 3.5 } } })).toBeNull()
  })
  it('returns the entry only when bufferView and size are safe integers and the format is rgba16f', () => {
    setSkyCubeDrawn(true)
    try {
      expect(skyCubeOf({ ciel: { cubemap: { bufferView: 42, size: 256, format: 'rgba16f', max: 3.5 } } })).toEqual({ bufferView: 42, size: 256 })
    } finally {
      setSkyCubeDrawn(false)
    }
  })
  it('is null when absent, malformed, or the format differs', () => {
    expect(skyCubeOf({})).toBeNull()
    expect(skyCubeOf({ ciel: {} })).toBeNull()
    expect(skyCubeOf({ ciel: { cubemap: 'rgba16f' } })).toBeNull()
    expect(skyCubeOf({ ciel: { cubemap: { bufferView: 42, size: 256, format: 'rgba8' } } })).toBeNull()
    expect(skyCubeOf({ ciel: { cubemap: { bufferView: -1, size: 256, format: 'rgba16f' } } })).toBeNull()
    expect(skyCubeOf({ ciel: { cubemap: { bufferView: 42.5, size: 256, format: 'rgba16f' } } })).toBeNull()
    expect(skyCubeOf({ ciel: { cubemap: { bufferView: 42, size: 0, format: 'rgba16f' } } })).toBeNull()
    expect(skyCubeOf({ ciel: { cubemap: { bufferView: 42, format: 'rgba16f' } } })).toBeNull()
  })
})

describe('skyBackgroundOf', () => {
  it('picks the Forge color, else the level cube, else the fallback', () => {
    const forge: [number, number, number] = [0.5, 0.90625, 1]
    const cube = new THREE.CubeTexture()
    expect(skyBackgroundOf(forge, cube)).toBe('forge')
    expect(skyBackgroundOf(forge, null)).toBe('forge')
    expect(skyBackgroundOf(null, cube)).toBe('cube')
    expect(skyBackgroundOf(null, null)).toBe('fallback')
  })
})

describe('sunIntensityOf', () => {
  it('returns the declared game intensity as published, without any daylight normalization', () => {
    expect(sunIntensityOf({ levelupSun: { intensity: 9 } })).toBe(9)
    // Origin (Forge, fo08_wetland) declares 2; the sun takes 2 x pi, not a full-daylight sun.
    expect(sunIntensityOf({ levelupSun: { intensity: 2 } })).toBe(2)
    expect(sunIntensityOf({ levelupSun: { intensity: 1 } })).toBe(1)
    // Streets: sun 0.05, a night.
    expect(sunIntensityOf({ levelupSun: { intensity: 0.05 } })).toBe(0.05)
    expect(sunIntensityOf({ ciel: { sunIntensity: 0 } })).toBe(0)
    // Absent: null (the view falls back to Recharge's 9), and unreadable values are dropped.
    expect(sunIntensityOf({})).toBeNull()
    expect(sunIntensityOf({ levelupSun: { intensity: -3 } })).toBeNull()
    expect(sunIntensityOf({ levelupSun: { intensity: '9' } })).toBeNull()
  })
  it('keeps the fallback for old GLBs and validates the texture', () => {
    expect(lireCiel({})).toBeNull()
    expect(lireCiel({ ciel: {} })).toEqual({ texture: null, color: null })
    expect(lireCiel({ ciel: { cloudTexture: 3 }, levelupSun: { color: [1, 0.9, 0.8] } })).toEqual({ texture: 3, color: [1, 0.9, 0.8] })
    expect(lireCiel({ ciel: { cloudTexture: -1 }, levelupSun: { color: [1, 'x', 0] } })).toEqual({ texture: null, color: null })
  })
  it('places the sun on three.js axes and keeps the sky out of depth and fog', () => {
    const texture = new THREE.Texture()
    const sky = creerCiel({ azimuth: 90, elevation: 30 }, texture, [1, 0.9, 0.8], 1)
    expect(sky.material.uniforms.sunPosition.value.toArray()).toEqual(expect.arrayContaining([expect.any(Number)]))
    expect(sky.material.uniforms.sunPosition.value.y).toBeCloseTo(225000)
    expect(sky.material.uniforms.sunPosition.value.z).toBeLessThan(0)
    expect(sky.material.uniforms.sunColor.value.toArray()).toEqual([1, 0.9, 0.8])
    expect(sky.material.depthTest).toBe(false)
    expect(sky.material.depthWrite).toBe(false)
    expect(sky.material.fog).toBe(false)
    expect(sky.material.uniforms.cloudMask.value).toBe(texture)
    sky.geometry.dispose()
    sky.material.dispose()
    texture.dispose()
  })
  it('darkens the sky and clouds according to the map\'s direct light', () => {
    const night = creerCiel({ azimuth: 0, elevation: 10 }, new THREE.Texture(), null, 0.05 / 8)
    expect(night.material.uniforms.daylight.value).toBeCloseTo(0.05 / 8)
    expect(night.material.fragmentShader.match(/retColor, daylight\), 1\.0 \);/g)).toHaveLength(1)
    expect(creerCiel({ azimuth: 0, elevation: 10 }, null, null, 4).material.uniforms.daylight.value).toBe(1)
  })
})

