// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { containedBox, HUD_LIGHT_FRAGMENT, HUD_LIGHT_SOURCES, HudLightPass, uvRectOf } from './hudLight3d'

describe('uvRectOf', () => {
  it('maps an element box to the view in UV, y up', () => {
    const view = { left: 100, top: 50, width: 1000, height: 500 }
    expect(uvRectOf({ left: 100, top: 50, width: 1000, height: 500 }, view)).toEqual([0, 0, 1, 1])
    // The top-left quarter of the view: its top edge is UV y 1.
    expect(uvRectOf({ left: 100, top: 50, width: 500, height: 250 }, view)).toEqual([0, 0.5, 0.5, 1])
    expect(uvRectOf({ left: 0, top: 0, width: 0, height: 10 }, view)).toBeNull()
  })
})

describe('containedBox', () => {
  it('centers the drawing buffer as object-fit: contain does', () => {
    // A 16:9 buffer in a 4:3 element: bars above and below.
    expect(containedBox({ left: 0, top: 0, width: 1200, height: 900 }, 1920, 1080)).toEqual({ left: 0, top: 112.5, width: 1200, height: 675 })
  })
})

describe('HudLightPass', () => {
  it('has one sampler per source in one program', () => {
    for (let i = 0; i < HUD_LIGHT_SOURCES.length; i++) expect(HUD_LIGHT_FRAGMENT).toContain(`uniform sampler2D tLight${i};`)
    expect(HUD_LIGHT_SOURCES).toEqual(['reticle', 'scope', 'killBand', 'shield', 'corner', 'wires'])
  })
  it("lays each source's covering layer on the scene before adding its light (the game's UI surface order)", () => {
    for (let i = 0; i < HUD_LIGHT_SOURCES.length; i++) {
      expect(HUD_LIGHT_FRAGMENT).toContain(`uniform sampler2D tCover${i};`)
      const cover = HUD_LIGHT_FRAGMENT.indexOf(`coverOf(s, tCover${i}`)
      expect(cover).toBeGreaterThan(0)
      expect(HUD_LIGHT_FRAGMENT.indexOf(`lightOf(tLight${i}`, cover)).toBeGreaterThan(cover)
    }
    const pass = new HudLightPass()
    const canvas = document.createElement('canvas')
    pass.set('scope', canvas, [0, 0, 1, 1], 1, canvas)
    expect(pass.active).toBe(true)
    pass.set('scope', null, null, 0)
    expect(pass.active).toBe(false)
    pass.dispose()
  })

  it('makes a new texture when a canvas changes size (three keeps a texture\'s first storage: a resized canvas drew as a scaled ghost)', () => {
    const pass = new HudLightPass()
    try {
      const uniforms = (pass as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms
      const light = document.createElement('canvas'), cover = document.createElement('canvas')
      light.width = cover.width = 1600; light.height = cover.height = 900
      pass.set('shield', light, [0, 0, 1, 1], 1, cover)
      const first = uniforms.tLight3.value, firstCover = uniforms.tCover3.value
      pass.set('shield', light, [0, 0, 1, 1], 1, cover)
      expect(uniforms.tLight3.value).toBe(first)
      expect(uniforms.tCover3.value).toBe(firstCover)
      light.width = cover.width = 1120; light.height = cover.height = 630
      pass.set('shield', light, [0, 0, 1, 1], 1, cover)
      expect(uniforms.tLight3.value).not.toBe(first)
      expect(uniforms.tCover3.value).not.toBe(firstCover)
      expect((uniforms.tLight3.value as THREE.CanvasTexture).image).toBe(light)
    } finally {
      pass.dispose()
    }
  })

  it("composites a GPU-made surface (linear P, coverage A) as scene x (1 - A g) + P g, in the one program", () => {
    for (let i = 0; i < HUD_LIGHT_SOURCES.length; i++) expect(HUD_LIGHT_FRAGMENT).toContain(`if (uSurface${i} > 0.5) s = surfaceOf(s, tLight${i}`)
    expect(HUD_LIGHT_FRAGMENT).toContain('return s * (1.0 - clamp(p.a * gain, 0.0, 1.0)) + max(p.rgb, vec3(0.0)) * gain;')
    const pass = new HudLightPass()
    try {
      const uniforms = (pass as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms
      const tex = new THREE.Texture()
      pass.setSurface('shield', tex, [0, 0, 1, 1], 0.9)
      expect(pass.active).toBe(true)
      expect(uniforms.uSurface3.value).toBe(1)
      expect(uniforms.tLight3.value).toBe(tex)
      expect(uniforms.uGain3.value).toBe(0.9)
      // A canvas pair takes the slot back.
      pass.set('shield', document.createElement('canvas'), [0, 0, 1, 1], 1)
      expect(uniforms.uSurface3.value).toBe(0)
      pass.setSurface('shield', tex, [0, 0, 1, 1], 1)
      pass.setSurface('shield', null, null, 0)
      expect(pass.active).toBe(false)
      expect(uniforms.uSurface3.value).toBe(0)
    } finally {
      pass.dispose()
    }
  })

  it('is active only while a source has light, and adds none while suspended', () => {
    const pass = new HudLightPass()
    try {
      expect(pass.active).toBe(false)
      const canvas = document.createElement('canvas')
      pass.set('reticle', canvas, [0.4, 0.4, 0.6, 0.6], 0.8)
      expect(pass.active).toBe(true)
      const uniforms = (pass as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms
      expect(uniforms.uGain0.value).toBe(0.8)
      expect((uniforms.tLight0.value as THREE.CanvasTexture).premultiplyAlpha).toBe(true)
      let gainInside = -1
      const renderer = { autoClear: true, setRenderTarget: () => {} } as unknown as THREE.WebGLRenderer
      const quad = (pass as unknown as { quad: { render: () => void } }).quad
      quad.render = () => { gainInside = uniforms.uGain0.value as number }
      const target = { texture: null } as unknown as THREE.WebGLRenderTarget
      pass.without(() => pass.render(renderer, target, target))
      expect(gainInside).toBe(0)
      expect(uniforms.uGain0.value).toBe(0.8)
      pass.set('reticle', null, null, 0)
      expect(pass.active).toBe(false)
    } finally {
      pass.dispose()
    }
  })
})
