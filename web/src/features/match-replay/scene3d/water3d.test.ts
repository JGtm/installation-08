// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { graftWater, makeWaterProbe, readWater, snapshotable, waterBody, waterFog, waterLawOf, waterMaterial, WATER_PROBE_NAME, WaterSnapshot, type WaterInfo } from './water3d'
import { PROBE_RENDER_ORDER } from './highlightMeter3d'

const info: WaterInfo = {
  shader: 0x0278b76b,
  values: {
    fog_blend_scale: 0.5, fog_blend_bias: 0, fog_cloudiness: 0.5, fog_opacity: 0.25, fog_opacity_blend: 1,
    fog_top_down_modifier: 0, surface_energy_loss: 0, surface_porosity: 0, water_roughness: 0.1,
  },
  colors: { fog_color_top: [0.2, 0.4, 0.6], fog_color_btm: [0, 0, 0] },
}

describe('readWater', () => {
  it('reads extras.eau with both fog colors, and nothing else', () => {
    expect(readWater(info)).toBe(info)
    expect(readWater(undefined)).toBeNull()
    expect(readWater({ values: {}, colors: { fog_color_top: [1, 1, 1] } })).toBeNull()
    expect(readWater({ values: {}, colors: { fog_color_top: [1, 1, 1], fog_color_btm: [0, 0, Number.NaN] } })).toBeNull()
  })
})

describe('waterBody', () => {
  const law = waterLawOf(info)
  it('tints by depth: lerp(btm, top, saturate(scale d + bias)) * 0.5', () => {
    expect(waterFog(law, 0)).toEqual([0, 0, 0])
    expect(waterFog(law, 1).map((c) => +c.toFixed(6))).toEqual([0.05, 0.1, 0.15])
    expect(waterFog(law, 10).map((c) => +c.toFixed(6))).toEqual([0.1, 0.2, 0.3])
  })
  it('shows the scene behind shallow water and covers it with the lit fog as it deepens', () => {
    const scene: [number, number, number] = [1, 1, 1]
    const lit: [number, number, number] = [0.3, 0.3, 0.3]
    // At the shore (d = 0) the water lets the scene through untouched.
    expect(waterBody(law, scene, lit, 0, 1)).toEqual([1, 1, 1])
    // At d = 2: opacity = saturate(0.25 d)^1 = 0.5, k = 0.25 * saturate(1 * d) = 0.25,
    // fog = (0.1, 0.2, 0.3); tinted = scene * lerp(1, fog, k), covered = lerp(scene, lit, opacity),
    // body = lerp(tinted, covered, cloudiness 0.5).
    const body = waterBody(law, scene, lit, 2, 1)
    const fog = [0.1, 0.2, 0.3]
    body.forEach((c, i) => {
      const tinted = 1 + (fog[i] - 1) * 0.25
      const covered = 1 + (0.3 - 1) * 0.5
      expect(c).toBeCloseTo(tinted + (covered - tinted) * 0.5, 6)
    })
  })
  it('hides the scene once cloudiness * opacity reaches 1, and loses surface_energy_loss', () => {
    const opaque = waterLawOf({ ...info, values: { ...info.values, fog_cloudiness: 1, fog_opacity: 1, surface_energy_loss: 0.25 } })
    expect(waterBody(opaque, [5, 5, 5], [0.4, 0.4, 0.4], 3, 1).map((c) => +c.toFixed(6))).toEqual([0.3, 0.3, 0.3])
  })
})

describe('waterMaterial', () => {
  it('grafts three r170 physical program at its three anchors', () => {
    const fragment = THREE.ShaderLib.physical.fragmentShader
    const grafted = graftWater(fragment)
    expect(grafted).not.toBeNull()
    expect(grafted).toContain('waterBodyOf(waterScene, waterFog')
    expect(graftWater('void main() {}')).toBeNull()
  })
  it('is opaque, drawn after the opaque list, and writes depth', () => {
    const m = waterMaterial(info, new WaterSnapshot())
    expect(m.transparent).toBe(true)
    expect(m.blending).toBe(THREE.NoBlending)
    expect(m.depthWrite).toBe(true)
    expect(m.metalness).toBe(0)
    expect(m.roughness).toBeCloseTo(0.1)
    const shader = { fragmentShader: THREE.ShaderLib.physical.fragmentShader, vertexShader: '', uniforms: {} as Record<string, THREE.IUniform> }
    m.onBeforeCompile(shader as never, {} as THREE.WebGLRenderer)
    expect(Object.keys(shader.uniforms)).toEqual(expect.arrayContaining(['uWaterScene', 'uWaterDepth', 'uWaterSnap', 'uWaterTop', 'uWaterLaw']))
  })
})

describe('the snapshot', () => {
  it('copies only a plain 2D target with a depth texture', () => {
    const depth = new THREE.DepthTexture(4, 4)
    expect(snapshotable(new THREE.WebGLRenderTarget(4, 4, { depthTexture: depth }), 0, 0)).toBe(true)
    expect(snapshotable(null, 0, 0)).toBe(false)
    expect(snapshotable(new THREE.WebGLRenderTarget(4, 4), 0, 0)).toBe(false)
    expect(snapshotable(new THREE.WebGLRenderTarget(4, 4, { depthTexture: depth, samples: 4 }), 0, 0)).toBe(false)
    expect(snapshotable(new THREE.WebGLCubeRenderTarget(4) as THREE.WebGLRenderTarget, 0, 0)).toBe(false)
  })
  it('turns itself off for a render it cannot copy', () => {
    const s = new WaterSnapshot()
    s.uniforms.uWaterSnap.value = 1
    const renderer = { getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0 } as unknown as THREE.WebGLRenderer
    s.capture(renderer, new THREE.PerspectiveCamera())
    expect(s.uniforms.uWaterSnap.value).toBe(0)
  })
  it('copies at most once per render, however many probes run in it', () => {
    const s = new WaterSnapshot()
    const info = { render: { frame: 7 } }
    let asked = 0
    const renderer = { info, getRenderTarget: () => { asked++; return null }, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0 } as unknown as THREE.WebGLRenderer
    const camera = new THREE.PerspectiveCamera()
    s.capture(renderer, camera)
    s.uniforms.uWaterSnap.value = 1 // as a copy this render would have left it
    s.capture(renderer, camera) // a second probe, same render: nothing done, the flag kept
    expect(asked).toBe(1)
    expect(s.uniforms.uWaterSnap.value).toBe(1)
    info.render.frame = 8 // the next render copies again
    s.capture(renderer, camera)
    expect(asked).toBe(2)
    expect(s.uniforms.uWaterSnap.value).toBe(0)
  })
  it('probe: first after the meter probe, never culled or moved off the scene pass, released with its geometry', () => {
    const s = new WaterSnapshot()
    const probe = makeWaterProbe(s)
    expect(probe.name).toBe(WATER_PROBE_NAME)
    expect(probe.renderOrder).toBe(PROBE_RENDER_ORDER + 1)
    expect(probe.frustumCulled).toBe(false)
    const material = probe.material as THREE.Material
    expect(material.transparent && material.depthWrite === false).toBe(false)
    expect(new THREE.Box3().setFromObject(probe).isEmpty()).toBe(true)
    s.uniforms.uWaterSnap.value = 1
    probe.geometry.dispose()
    expect(s.uniforms.uWaterSnap.value).toBe(0)
  })
})
