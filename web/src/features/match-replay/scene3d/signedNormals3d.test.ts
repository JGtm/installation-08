// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { cloneMaterial } from './cloneMaterial3d'
import { copyPerProbe } from './lighting'
import { NORMAL_MAPS_INCLUDE, RawSurfaceMaterial, TANGENT_NORMAL_MAPS, isSignedNormal } from './signedNormals3d'

const signed = () => new THREE.CompressedTexture([], 4, 4, THREE.SIGNED_RED_GREEN_RGTC2_Format)
const PLAIN = new THREE.MeshStandardMaterial().customProgramCacheKey()

/** The fragment shader `m` compiles, before three resolves its includes. */
function fragment(m: THREE.Material): string {
  const p = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms
  m.onBeforeCompile(p, {} as THREE.WebGLRenderer)
  return p.fragmentShader
}

describe('RawSurfaceMaterial', () => {
  it('reads a signed normal map as the game stores it, in a program of its own', () => {
    const m = new RawSurfaceMaterial({ normalMap: signed() })
    expect(fragment(m)).toContain('vec3 tangentNormal( vec3 s )')
    expect(fragment(m)).toContain('tangentNormal( texture2D( normalMap, vNormalMapUv ).xyz )')
    expect(m.customProgramCacheKey()).not.toBe(PLAIN)
  })

  it('is three\'s own material with any other normal map, or none', () => {
    for (const normalMap of [null, new THREE.Texture()]) {
      const m = new RawSurfaceMaterial({ normalMap })
      expect(isSignedNormal(normalMap)).toBe(false)
      expect(fragment(m)).toBe(THREE.ShaderLib.standard.fragmentShader)
      expect(m.customProgramCacheKey()).toBe(PLAIN)
      expect(m.type).toBe('MeshStandardMaterial')
    }
  })

  it('reads it in every copy too, each copy by its own map', () => {
    const m = new RawSurfaceMaterial({ normalMap: signed() })
    for (const copy of [m.clone(), cloneMaterial(m)]) {
      expect(copy).toBeInstanceOf(RawSurfaceMaterial)
      expect(copy.customProgramCacheKey()).toBe(m.customProgramCacheKey())
      expect(fragment(copy)).toBe(fragment(m))
      copy.normalMap = null
      expect(copy.customProgramCacheKey()).toBe(PLAIN)
      expect(m.customProgramCacheKey()).not.toBe(PLAIN)
    }
    expect(copyPerProbe(m).customProgramCacheKey()).toBe(m.customProgramCacheKey())
  })
})

describe('the tangent-space normal chunk', () => {
  const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

  it('is three\'s own, its sample read by tangentNormal, the other kinds left to three', () => {
    const three = lines(THREE.ShaderChunk.normal_fragment_maps)
    const from = three.indexOf('#elif defined( USE_NORMALMAP_TANGENTSPACE )')
    const branch = three.slice(from + 1, three.indexOf('#elif defined( USE_BUMPMAP )'))
    expect(branch).toHaveLength(3)
    const ours = lines(TANGENT_NORMAL_MAPS)
    expect(ours[0]).toBe('#ifdef USE_NORMALMAP_TANGENTSPACE')
    expect(ours.slice(1, 4)).toEqual(branch.map((l) => l.replace('texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0', 'tangentNormal( texture2D( normalMap, vNormalMapUv ).xyz )')))
    expect(ours[1]).toContain('tangentNormal(')
    expect(ours.slice(4)).toEqual(['#else', NORMAL_MAPS_INCLUDE, '#endif'])
    expect(THREE.ShaderLib.standard.fragmentShader).toContain(NORMAL_MAPS_INCLUDE)
  })
})
