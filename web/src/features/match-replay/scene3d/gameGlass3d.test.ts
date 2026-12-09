// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { GLASS_INDIRECT_OK, gameGlassAlpha, gameGlassKey, gameGlassMaterial, readGameGlass, readGlassMaps, setGlassMap } from './gameGlass3d'

// Aquarius's courtyard window dcaf1700 (libtool material, shader 71ea41c5).
const AQUARIUS = { proche: 0.7, loin: 0.9, fonduDebut: 0, fonduFin: 2, exposant: 1, couleur: [0.15896086, 0.17788847, 0.17788847] as [number, number, number] }

describe('gameGlass3d', () => {
  it('reads extras.verre and refuses a malformed one', () => {
    expect(readGameGlass(AQUARIUS)).toEqual(AQUARIUS)
    expect(readGameGlass(undefined)).toBeNull()
    expect(readGameGlass({ ...AQUARIUS, couleur: [1, 2] })).toBeNull()
    expect(readGameGlass({ ...AQUARIUS, loin: 'x' })).toBeNull()
  })

  it('runs program 49b7ba22 alpha: near/far by a smoothstep over the fade, then the fresnel term', () => {
    // Face on, at the camera: base_opacity; past the fade end: base_far_opacity.
    expect(gameGlassAlpha(AQUARIUS, 0, 1)).toBeCloseTo(0.7, 6)
    expect(gameGlassAlpha(AQUARIUS, 5, 1)).toBeCloseTo(0.9, 6)
    // Halfway through the fade the smoothstep is 0.5.
    expect(gameGlassAlpha(AQUARIUS, 1, 1)).toBeCloseTo(0.8, 6)
    // Grazing (facing 0): fully opaque at exponent 1; facing 0.5 adds (1 - near) x 0.5.
    expect(gameGlassAlpha(AQUARIUS, 5, 0)).toBeCloseTo(1, 6)
    expect(gameGlassAlpha(AQUARIUS, 5, 0.5)).toBeCloseTo(0.9 + 0.1 * 0.5, 6)
  })

  it('is a lit, blended, depth-transparent material at the base color, one program for every recipe', () => {
    const m = gameGlassMaterial(AQUARIUS)
    expect(m.transparent).toBe(true)
    expect(m.depthWrite).toBe(false)
    expect(m.side).toBe(THREE.FrontSide)
    expect(m.color.r).toBeCloseTo(AQUARIUS.couleur[0], 6)
    expect(m.color.g).toBeCloseTo(AQUARIUS.couleur[1], 6)
    const other = gameGlassMaterial({ ...AQUARIUS, proche: 0.4 })
    expect(other.customProgramCacheKey()).toBe(m.customProgramCacheKey())
    expect(gameGlassKey(AQUARIUS)).not.toBe(gameGlassKey({ ...AQUARIUS, proche: 0.4 }))
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, fragmentShader: '#include <lights_physical_pars_fragment>\nvoid main() {\n#include <opaque_fragment>\n}', vertexShader: '' }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('uniform vec4 uGlassFade')
    expect(shader.fragmentShader).toContain('diffuseColor.a =')
    // three's vViewPosition already points to the camera (the game's -V): negating it made every
    // pixel face away and the glass opaque (Aquarius's 04 window, 2026-12-05).
    expect(shader.fragmentShader).toContain('dot(normalize(vViewPosition), normal)')
    expect(shader.fragmentShader).not.toContain('vViewPosition) * -1.0')
    expect((shader.uniforms.uGlassFade.value as THREE.Vector4).toArray()).toEqual([0.7, 0.9, 0, 2])
  })

  it('draws the surface: roughness and metal from the control maps, the indirect terms at the glass Fresnel', () => {
    // Recharge's skylight 4faa9c4f (Library level-glass.md): roughness 0.369/0.02, metal 1, base color 1.
    const surface = { rugBlanc: 0.369, rugNoir: 0.02, metalBlanc: 1, metalNoir: 0, fPuissance: 5, stries: 0 }
    const skylight = { ...AQUARIUS, couleur: [1, 1, 1] as [number, number, number], surface }
    expect(readGameGlass(skylight)).toEqual(skylight)
    expect(readGameGlass({ ...skylight, surface: { ...surface, stries: 'x' } })?.surface).toBeUndefined()
    const maps = readGlassMaps({ controle: { index: 3, transform: [2, 2, 0, 0] }, stries: { index: 'x' } })
    expect(maps).toEqual({ controle: { index: 3, transform: [2, 2, 0, 0] } })
    expect(gameGlassKey(skylight, maps)).not.toBe(gameGlassKey(skylight))
    const m = gameGlassMaterial(skylight)
    expect(m.customProgramCacheKey()).toBe(gameGlassMaterial(AQUARIUS).customProgramCacheKey())
    const tex = new THREE.Texture()
    setGlassMap(m, 'controle', tex, maps.controle!)
    expect(GLASS_INDIRECT_OK).toBe(true)
    const fragment = 'void main() {\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n}\n#include <lights_physical_pars_fragment>'
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, fragmentShader: fragment, vertexShader: 'void main() {\n#include <begin_vertex>\n}' }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer)
    expect((shader.uniforms.uGlassSurface.value as THREE.Vector4).toArray().map((v) => Math.round(v * 1e3) / 1e3)).toEqual([0.369, 0.02, 1, 0])
    expect(shader.uniforms.uGlassControl.value).toBe(tex)
    expect((shader.uniforms.uGlassControlXf.value as THREE.Vector4).toArray()).toEqual([2, 2, 0, 0])
    expect(shader.fragmentShader).toContain('roughnessFactor = mix(glassCtrl.r')
    expect(shader.fragmentShader).toContain('float metalnessFactor = glassCtrl.g')
    expect(shader.fragmentShader).toContain('reflectedLight.indirectSpecular += radiance * glassF;')
    expect(shader.fragmentShader).not.toContain('multiScattering * cosineWeightedIrradiance')
    expect(shader.fragmentShader).toContain('#define GAME_FRESNEL_POWER uGlassFresnel.x')
    expect(shader.vertexShader).toContain('vGlassUv = uv2;')
  })

  it('declares everything before its first use in three\'s real fragment order (the W compile failure)', () => {
    // On W the program never compiled: glassFresnel and glassMetal were declared at main, after the
    // lighting chunk that calls them, and the glass #define came after GAME_LOBE_HEAD's #ifndef,
    // which the baked-light graft puts at the PhysicalMaterial struct inside that chunk.
    const m = gameGlassMaterial(AQUARIUS)
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, fragmentShader: THREE.ShaderLib.physical.fragmentShader, vertexShader: THREE.ShaderLib.physical.vertexShader }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer)
    const f = shader.fragmentShader
    const at = (s: string) => f.indexOf(s)
    expect(at('vec3 glassFresnel(')).toBeGreaterThan(-1)
    expect(at('vec3 glassFresnel(')).toBeLessThan(at('glassFresnel( material.specularColor'))
    expect(at('float glassMetal')).toBeLessThan(at('glassFresnel( material.specularColor'))
    expect(at('#define GAME_FRESNEL_POWER uGlassFresnel.x')).toBeLessThan(at('struct PhysicalMaterial'))
    expect(at('uniform vec2 uGlassFresnel;')).toBeLessThan(at('void main()'))
    expect(f.split('#define GAME_FRESNEL_POWER').length).toBe(2)
  })
})
