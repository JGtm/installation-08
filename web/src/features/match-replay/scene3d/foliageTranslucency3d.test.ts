// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'

import {
  applyFoliage,
  FOLIAGE_DEFINE,
  foliageAmountOf,
  foliageColorOf,
  foliageTintOf,
  FOLIAGE_TINT_AT,
  FOLIAGE_TINT_DEFINE,
  foliageTransmissionOf,
  foliageUniforms,
  foliageWeightAmountOf,
  FOLIAGE_WEIGHT_DEFINE,
  foliageWrapOf,
  type FoliageTranslucency,
} from './foliageTranslucency3d'
import { layeredMaterial, ownProgram } from './layeredMaterial'

// Live Fire's grass, material 675a9576 (libtool material: c[10] .. c[16]).
const LIVE_FIRE: FoliageTranslucency = { code: 2, epaisseur: [0.6, 0.4], fondu: 5, multiplicateurLoin: 1, fonduHauteur: 0.5, hauteurInstance: 4 }

/** The program text with three's includes expanded, to check what is declared before what. */
function expand(source: string): string {
  return source.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_m, name: string) => expand((THREE.ShaderChunk as Record<string, string>)[name] ?? ''))
}

describe('foliage translucency', () => {
  it('wraps N.L by the code, as the deferred pass does (0.1 for code 2, 0 for 5, 0.5 otherwise)', () => {
    expect([0, 1, 2, 3, 5, 6].map(foliageWrapOf)).toEqual([0.5, 0.5, 0.1, 0.5, 0, 0.5])
  })

  it('colors the transmission by the code: saturate(2 x albedo) for 1 and 2, the table from 3', () => {
    expect(foliageColorOf(2, [0.1, 0.3, 0.6])).toEqual([0.2, 0.6, 1])
    expect(foliageColorOf(0, [0.1, 0.3, 0.6])).toEqual([0.1, 0.3, 0.6])
    expect(foliageColorOf(3, [0, 0, 0])).toEqual([0.52, 0.72, 0.13])
    expect(foliageColorOf(6, [0, 0, 0])).toEqual([0.44, 0.53, 0.95])
  })

  it('takes the G-buffer amount from the control blue, the distance fade and the blade height (03dfe9db %310)', () => {
    // thickness 0.5 x 0.6 + 0.4 = 0.7; far multiplier 1: no distance fade; height fade 0.5.
    expect(foliageAmountOf(LIVE_FIRE, 0.5, 30, 1)).toBeCloseTo(0.3, 6)
    expect(foliageAmountOf(LIVE_FIRE, 0.5, 30, 0.8)).toBeCloseTo(0.2, 6)
    expect(foliageAmountOf(LIVE_FIRE, 0.5, 30, 0)).toBe(0)
    expect(foliageAmountOf(LIVE_FIRE, 0, 1, 1)).toBeCloseTo(0.6, 6)
    // A far multiplier below 1 fades the amount toward it with distance / fade distance.
    expect(foliageAmountOf({ ...LIVE_FIRE, multiplicateurLoin: 0.5 }, 0, 10, 1)).toBeCloseTo(0.3, 6)
    expect(foliageAmountOf({ ...LIVE_FIRE, multiplicateurLoin: 0.5 }, 0, 2.5, 1)).toBeCloseTo(0.45, 6)
  })

  it('transmits only through the back: wrapT is 0 from N.L 0.5, the lobe peaks looking at the light', () => {
    expect(foliageTransmissionOf(0.5, -1, 1, 0.5, 0.04)).toBe(0)
    const behind = foliageTransmissionOf(-1, -1, 1, 0.5, 0.04)
    const aside = foliageTransmissionOf(-1, 0, 1, 0.5, 0.04)
    // t = 1: D = a / (pi a^2) = 1 / (pi 0.25); wrapT = saturate(1.5 x 0.8165) = 1; F = F0 at L.H 1.
    expect(behind).toBeCloseTo((1 / (Math.PI * 0.25)) * (1 - 0.04), 5)
    expect(aside).toBeCloseTo((0.25 / Math.PI) * (1 - 0.04), 5)
  })

  it('packs the uniforms: thickness, fade, far multiplier; height fade, instance height, code, wrap', () => {
    const u = foliageUniforms(LIVE_FIRE)
    expect(u.uFoliageA.value).toEqual([0.6, 0.4, 5, 1])
    expect(u.uFoliageB.value).toEqual([0.5, 4, 2, 0.1])
  })

  it('grafts RE_Direct_Foliage after three\'s physical lights and before main, with its declarations in order', async () => {
    const parser = { getDependency: async () => new THREE.Texture() } as unknown as GLTFParser
    const info = { couches: [{ sorte: 'degrade' as const, controle: 0, texture: 0 }], masque: -1, jeuMasque: 0, jeuCouches: 0, translucidite: LIVE_FIRE }
    expect(ownProgram(info)).toBe(true)
    const m = await layeredMaterial(new THREE.MeshStandardMaterial(), info, parser)
    expect(m.customProgramCacheKey()).toBe('couches-v18-tr')
    const plain = await layeredMaterial(new THREE.MeshStandardMaterial(), { ...info, translucidite: undefined }, parser)
    expect(plain.customProgramCacheKey()).toBe('couches-v18')
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.uniforms.uFoliageB.value).toEqual([0.5, 4, 2, 0.1])
    expect(shader.vertexShader.startsWith(FOLIAGE_DEFINE)).toBe(true)
    expect(shader.fragmentShader.startsWith(FOLIAGE_DEFINE)).toBe(true)
    const f = expand(shader.fragmentShader)
    const at = (s: string) => f.indexOf(s)
    expect(at('vec4 layerControlAt(')).toBeGreaterThan(-1)
    expect(at('vec4 layerControlAt(')).toBeLessThan(at('float foliageAmount()'))
    expect(at('struct PhysicalMaterial {')).toBeLessThan(at('void RE_Direct_Foliage('))
    expect(at('void RE_Direct_Physical(')).toBeLessThan(at('void RE_Direct_Foliage('))
    expect(at('#define RE_Direct RE_Direct_Foliage')).toBeLessThan(at('void main()'))
    expect(at('gFoliageAmount = foliageAmount();')).toBeGreaterThan(at('Surface surf = layered();'))
    expect(at('gFoliageAmount = foliageAmount();')).toBeLessThan(at('RE_Direct( directLight'))
    const v = expand(shader.vertexShader)
    expect(v.indexOf('vBladeH = ')).toBeGreaterThan(v.indexOf('vec4 mvPosition'))
  })

  it('leaves a program without its anchors as it was', () => {
    const shader = { vertexShader: 'void main() {}', fragmentShader: 'void main() {}' }
    expect(() => applyFoliage(shader)).toThrow()
  })
})

describe('Forge foliage world tint (26d9cfc7, Library foliage-dxil.md "The tint term")', () => {
  // Solitude's Leafy Bush C, mat 6b25ba99 (libtool material: c[17], c[18]).
  const BUSH = { carte: 0, echelle: [1, 1] as [number, number], decalage: [0, 0] as [number, number], influences: [0.17, 0.3, 0.1] as [number, number, number], desaturation: 0, multiplicateur: 0.6, echelleMonde: 100 }
  it('adds the overlay term to the tinted atlas: A + overlay(sqrt(T), sqrt(A))^2', () => {
    // The decoder's atlas mean (linear 0.093, 0.095, 0.025) x surface_color_tint (0.624, 0.617, 0.768).
    const a: [number, number, number] = [0.093 * 0.624, 0.095 * 0.617, 0.025 * 0.768]
    // nnrt.a = 1: k = 0, T = A, o = 2A, albedo = A + 4A^2.
    const none = foliageTintOf(BUSH, a, [1, 1, 1], 1)
    none.forEach((c, i) => expect(c).toBeCloseTo(a[i] + 4 * a[i] * a[i], 6))
    // nnrt.a = 0: the tint map adds (1 - 0) x 0.6 x map x influences under the overlay.
    const full = foliageTintOf(BUSH, a, [0.5, 0.5, 0.5], 0)
    full.forEach((c, i) => expect(c).toBeGreaterThan(none[i]))
  })
  it('grafts the chain on the layered surface in its own program', () => {
    const shader = { vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: `#include <lights_physical_pars_fragment>\n#include <lights_fragment_begin>\n${FOLIAGE_TINT_AT[0]}` }
    expect(applyFoliage(shader, true)).toBe(true)
    expect(shader.fragmentShader).toContain(FOLIAGE_TINT_DEFINE)
    expect(shader.fragmentShader).toContain('surf.color = foliageTint(surf.color);')
    expect(shader.vertexShader).toContain('vFoliageWorld = ')
  })
})

describe('Forge foliage transmission amount (26d9cfc7, eefee68a)', () => {
  // Leafy Bush C, mat 6b25ba99: translucency_white 0.23, TRANSLUCENCY_AO_POWER 3.
  const T: [number, number] = [0.23, 3]
  it('is white x w^power x (1 - nnrt.a)', () => {
    expect(foliageWeightAmountOf(T, 1, 0)).toBeCloseTo(0.23, 6)
    expect(foliageWeightAmountOf(T, 0.5, 0)).toBeCloseTo(0.23 * 0.125, 6)
    expect(foliageWeightAmountOf(T, 1, 1)).toBe(0)
    expect(foliageWeightAmountOf(T, 0, 0)).toBe(0)
  })
  it('packs the constants in uFoliageC.yz', () => {
    const u = foliageUniforms({ ...LIVE_FIRE, enveloppe: 0.5, transmission: T })
    expect(u.uFoliageC.value).toEqual([0.5, 0.23, 3, 0])
    expect(foliageUniforms(LIVE_FIRE).uFoliageC.value).toEqual([1, 0, 0, 0])
  })
  it('reads the per-vertex weight in its own program', () => {
    const shader = { vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <lights_physical_pars_fragment>\n#include <lights_fragment_begin>' }
    expect(applyFoliage(shader, false, true)).toBe(true)
    expect(shader.vertexShader.startsWith(FOLIAGE_DEFINE + FOLIAGE_WEIGHT_DEFINE)).toBe(true)
    expect(shader.fragmentShader.startsWith(FOLIAGE_DEFINE + FOLIAGE_WEIGHT_DEFINE)).toBe(true)
    expect(shader.vertexShader).toContain('attribute float _poids;')
    expect(shader.vertexShader).toContain('vFoliageW = _poids;')
    const plain = { vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <lights_physical_pars_fragment>\n#include <lights_fragment_begin>' }
    applyFoliage(plain)
    expect(plain.vertexShader).not.toContain('_poids')
  })
})