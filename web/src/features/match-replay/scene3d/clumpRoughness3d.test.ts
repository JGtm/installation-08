// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it } from 'vitest'

import { applyRoughDistance, roughnessAtDistance, roughDistanceUniforms, type ClumpRoughDistance } from './clumpRoughness3d'
import { layeredMaterial, ownProgram } from './layeredMaterial'

// Live Fire's grass, material 675a9576 (libtool material c[20], c[21]): near 0.2 R + 0.6, far 0.4 R
// + 0.6, blended from 1 to 6 units; in matiere's convention [white + black, black].
const NEAR: [number, number] = [0.8, 0.6]
const FAR: ClumpRoughDistance = [1, 0.6, 1, 6]

/** The program text with three's includes expanded. */
function expand(source: string): string {
  return source.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_m, name: string) => expand((THREE.ShaderChunk as Record<string, string>)[name] ?? ''))
}

describe('clump roughness over distance', () => {
  it('remaps the control red near and far and blends by the camera distance (03dfe9db L1044-L1053)', () => {
    expect(roughnessAtDistance(NEAR, FAR, 0.5, 0)).toBeCloseTo(0.7, 6)
    expect(roughnessAtDistance(NEAR, FAR, 0.5, 1)).toBeCloseTo(0.7, 6)
    expect(roughnessAtDistance(NEAR, FAR, 0.5, 3.5)).toBeCloseTo(0.75, 6)
    expect(roughnessAtDistance(NEAR, FAR, 0.5, 40)).toBeCloseTo(0.8, 6)
    expect(roughnessAtDistance(NEAR, FAR, 0, 40)).toBeCloseTo(0.6, 6)
  })

  it('makes the clump its own program and grafts the blend after the layers\' roughness', async () => {
    const parser = { getDependency: async () => new THREE.Texture() } as unknown as GLTFParser
    const info = { couches: [{ sorte: 'degrade' as const, controle: 0, texture: 0, matiere: [0.8, 0.6, 0] as [number, number, number] }], masque: -1, jeuMasque: 0, jeuCouches: 0, rugositeDistance: FAR }
    expect(ownProgram(info)).toBe(true)
    expect(ownProgram({ ...info, rugositeDistance: undefined })).toBe(false)
    const m = await layeredMaterial(new THREE.MeshStandardMaterial(), info, parser)
    expect(m.customProgramCacheKey()).toBe('couches-v18-rd')
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.uniforms.uRoughDist.value).toEqual(roughDistanceUniforms(FAR).uRoughDist.value)
    const f = expand(shader.fragmentShader)
    const at = (s: string) => f.indexOf(s)
    expect(at('uniform vec4 uRoughDist;')).toBeGreaterThan(-1)
    expect(at('roughnessFactor = surf.ctl.y;')).toBeLessThan(at('float roughFar = '))
    expect(at('float roughFar = ')).toBeLessThan(at('metalnessFactor = surf.ctl.z;'))
  })

  it('leaves a program without its anchors as it was', () => {
    expect(() => applyRoughDistance({ fragmentShader: 'void main() {}' })).toThrow()
  })
})
