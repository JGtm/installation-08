// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import type { BakedAtlas } from './bakedLight'
import { BakedLight } from './bakedLightShader'
import { LAMP_APPLY } from './clusteredLightShader'
import { AO_APPLY, AO_TAKE, aoRegion, DIRECT_AO_HEAD, GTAO_FINAL_INTENSITY, GTAO_INTENSITY_MULTIPLIER, gtaoFinalIntensity, IndirectAo, indirectOcclusion } from './indirectAo3d'
import { LAYER_COMPOSE, LAYER_INJECTIONS } from './layeredMaterial'

describe('aoRegion', () => {
  it('puts the occlusion at half resolution below the atlas, in strips as wide as the atlas', () => {
    // 2560 x 1440 at half: 1280 x 720, two strips of a 1024-wide atlas.
    expect(aoRegion(1024, 200, 2560, 1440, 16384)).toEqual({ row: 200, width: 1280, height: 720, strip: 1024, strips: 2, total: 200 + 2 * 720, scale: 2 })
    expect(aoRegion(1024, 9, 1920, 1080, 16384)).toMatchObject({ width: 960, height: 540, strips: 1, total: 549 })
  })

  it('goes coarser until it fits the GPU, and gives up past 16x', () => {
    expect(aoRegion(1024, 100, 2560, 1440, 1000)).toMatchObject({ scale: 4, width: 640, height: 360, strips: 1, total: 460 })
    expect(aoRegion(1024, 100, 2560, 1440, 100)).toBeNull()
  })
})

describe('IndirectAo', () => {
  it('reads nothing until an occlusion is written, and keeps shared samplers on the atlas until then', () => {
    const atlas = new THREE.DataTexture(new Uint16Array(4), 1, 1)
    const ao = new IndirectAo(atlas)
    const sampler: THREE.IUniform = { value: null }
    ao.share(sampler)
    expect(sampler.value).toBe(atlas)
    ao.setOn(true)
    expect(ao.uniforms.uAoOn.value).toBe(0)
  })
})

describe('the baked light graft', () => {
  it('scales the indirect irradiance by the occlusion after the baked light, with its uniforms', () => {
    const atlas = { irradiance: new THREE.DataTexture(new Uint16Array(4), 1, 1), columns: 1, activeCount: 1, total: 1 } as BakedAtlas
    const light = new BakedLight([], atlas, 1)
    const m = new THREE.MeshStandardMaterial()
    light.apply(m)
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <lights_fragment_maps>' }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    const s = shader.fragmentShader
    expect(s).toContain('float indirectAo(vec3 w)')
    // After the baked light replaced the irradiance: the occlusion scales the result, never the direct light.
    expect(s.indexOf('irradiance = baked;')).toBeGreaterThan(-1)
    expect(s.indexOf('irradiance *= aoIndirect')).toBeGreaterThan(s.indexOf('irradiance = baked;'))
    expect(s).not.toMatch(/directDiffuse\s*\*=\s*aoIndirect/)
    expect(shader.uniforms.uAoOn).toBe(light.ao.uniforms.uAoOn)
    expect(shader.uniforms.uAoView).toBe(light.ao.uniforms.uAoView)
    expect(shader.uniforms.uBakedIrr.value).toBe(atlas.irradiance)
    expect(m.customProgramCacheKey()).toContain('|baked-v8')
  })

  it("takes the material's own occlusion with the screen-space one as one min, and occludes the reflections", () => {
    // The game's ao = min(material AO, GTAO, cavity) (e3685f08 6424-6435, 6636) on the indirect light.
    // The screen-space term goes to both: the direct lights' ao and the indirect light's.
    expect(AO_TAKE).toContain('gAoMin = min(gAoMin, aoScreen);')
    expect(AO_TAKE).toContain('gAoIndirect = min(gAoIndirect, aoScreen);')
    expect(AO_APPLY).toContain('float aoIndirect = gAoIndirect;')
    expect(AO_APPLY).toContain('#define INDIRECT_AO_APPLIED')
    // Specular occlusion sat(ao - 1 + pow(sat(N.V) + ao, exp2(-1 - 16 r))) on the reflections (e3685f08 6637-6648).
    const s = indirectOcclusion('a')
    expect(s).toContain('radiance *= saturate(aoIndirect - 1.0 + pow(aoNv + aoIndirect, exp2(-1.0 - 16.0 * aoR)));')
    expect(s).toContain('float aoR = clamp(roughnessFactor, 0.0, 0.99);')
    expect(s).not.toMatch(/\bdirect(Diffuse|Specular)\b/)
  })

  it('gives the sun and the lamps their AO weights from the same ao, taken before the lights begin', () => {
    const light = new BakedLight([], { irradiance: new THREE.DataTexture(new Uint16Array(4), 1, 1), columns: 1, activeCount: 1, total: 1 } as BakedAtlas, 1)
    const m = new THREE.MeshStandardMaterial()
    light.apply(m)
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <lights_pars_begin>\nvoid main() {\n#include <lights_fragment_begin>\n#include <lights_fragment_maps>\n}' }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    const s = shader.fragmentShader
    expect(s.indexOf('float gAoMin = 1.0;')).toBeGreaterThan(s.indexOf('#include <lights_pars_begin>'))
    expect(s.indexOf('float gAoIndirect = 1.0;')).toBeGreaterThan(s.indexOf('#include <lights_pars_begin>'))
    expect(s.indexOf('gAoMin = min(gAoMin, aoScreen);')).toBeLessThan(s.indexOf('#include <lights_fragment_begin>'))
    // pvAoParams: sun 0.15 (7ef7bccd 4165, 4244-4246) on the sun's color, so its diffuse and specular.
    expect(DIRECT_AO_HEAD).toContain('light.color *= aoLightWeight(0.15);')
    expect(DIRECT_AO_HEAD).toContain('#define getDirectionalLightInfo(l, i) aoSunLightInfo(l, i)')
    expect(LAMP_APPLY).toContain('float lampAo = aoLightWeight(lampColor.w > -1.5 ? 0.50 : 1.00);')
    expect(LAMP_APPLY).toMatch(/clusteredLamp\.color = [^;]*\* lampAo;/)
    light.dispose()
  })
})

describe('the GTAO exponent', () => {
  it("is the game's finalIntensity, 3 / layers x 0.75 x the quality's multiplier, High by default", () => {
    expect(gtaoFinalIntensity(GTAO_INTENSITY_MULTIPLIER.low)).toBeCloseTo(1.0125, 6)
    expect(gtaoFinalIntensity(GTAO_INTENSITY_MULTIPLIER.medium)).toBeCloseTo(1.0125, 6)
    expect(gtaoFinalIntensity(GTAO_INTENSITY_MULTIPLIER.high)).toBeCloseTo(0.75, 6)
    expect(gtaoFinalIntensity(GTAO_INTENSITY_MULTIPLIER.ultra)).toBeCloseTo(0.675, 6)
    expect(GTAO_FINAL_INTENSITY).toBeCloseTo(0.75, 6)
  })
})

describe('the layered materials', () => {
  it('leave the albedo unoccluded and hand their occlusion to the pixel ao', () => {
    const map = LAYER_INJECTIONS.find(([from]) => from === '#include <map_fragment>')![1]
    expect(map).toContain('diffuseColor.rgb = surf.color;\n#define MATERIAL_AO surf.ctl.x')
    expect(map).not.toContain('surf.color * surf.ctl.x')
    const begin = LAYER_INJECTIONS.find(([from]) => from === '#include <lights_fragment_begin>')![1]
    expect(begin.indexOf('gAoMin = min(gAoMin, MATERIAL_AO);')).toBeLessThan(begin.indexOf('#include <lights_fragment_begin>'))
    // The macro control map's occlusion reaches the indirect light only (Recharge audit): the direct
    // lights' ao (gAoMin) takes the layers' own occlusion without it.
    expect(begin).toContain('gAoIndirect = min(gAoIndirect, MATERIAL_AO * gMacroAo);')
    expect(begin).not.toContain('gAoMin = min(gAoMin, MATERIAL_AO * gMacroAo)')
    expect(LAYER_COMPOSE).toContain('gMacroAo = mix(1.0, mc.g, k.y);')
    expect(LAYER_COMPOSE).not.toContain('s.ctl.x *= mix(1.0, mc.g, k.y);')
    // Without the baked light's graft, the indirect light takes it before the lights end.
    const end = LAYER_INJECTIONS.find(([from]) => from === '#include <lights_fragment_end>')![1]
    expect(end).toContain('!defined( INDIRECT_AO_APPLIED )')
    expect(end).toContain('float aoIndirect = gAoIndirect;')
    expect(end.indexOf('float aoIndirect')).toBeLessThan(end.indexOf('#include <lights_fragment_end>'))
  })
})
