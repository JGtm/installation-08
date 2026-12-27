// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { neutralPaint } from './armorCoating3d'
import { MERGED_FLAG, MERGED_PROGRAM_KEY, deriveFragmentHead, mergedArmorMaterial, mergedFragmentHead } from './armorMerged3d'
import { ARMOR_FRAGMENT_HEAD, armorMaterial, packPaint } from './armorMaterial3d'

/** The chunks the paint shader and the merged one patch (three's own text, as onBeforeCompile sees it). */
function shader() {
  return {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: '#include <common>\n#include <uv_vertex>\n',
    fragmentShader: '#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_begin>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n',
  }
}

const GRADIENTS = { value: new THREE.DataArrayTexture() } as THREE.IUniform<THREE.Texture>

function input(normalMap: THREE.Texture | null = null) {
  return {
    arrays: { asg: { value: new THREE.DataArrayTexture() }, mask0: null, mask1: { value: new THREE.DataArrayTexture() }, normal: normalMap ? { value: new THREE.DataArrayTexture() } : null },
    table: new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType),
    gradients: GRADIENTS,
    normalMap,
  }
}

/** back maps a merged head's table and array reads back onto the paint shader's uniforms. */
function back(head: string): string {
  return head
    .replace(/texture\((uArmor\w+), vec3\(vArmorUv, ARMOR_TEXEL\(51\)\.[xyz]\)\)/g, 'texture2D($1, vArmorUv)')
    .replace(/ARMOR_TEXEL\(48\)/g, 'uArmorHas')
    .replace(/ARMOR_TEXEL\(49\)/g, 'uPaintGlobal')
    .replace(/ARMOR_TEXEL\(50\)\.xy/g, 'uPaintOffset')
    .replace(/ARMOR_TEXEL\(([^()]+)\)/g, 'uPaint[$1]')
}

const bodyOf = (head: string) => head.slice(head.indexOf('struct ArmorZone'))

describe('the merged fragment head', () => {
  it('reads the masks from arrays at the row\'s layers and the paint from the table, nothing from per-material uniforms', () => {
    const head = mergedFragmentHead() as string
    expect(head).toBe(deriveFragmentHead(ARMOR_FRAGMENT_HEAD))
    for (const map of ['uArmorAsg', 'uArmorMask0', 'uArmorMask1']) expect(head).toContain(`uniform highp sampler2DArray ${map};`)
    expect(head).toContain('uniform highp sampler2D uArmorTable;')
    expect(head).toContain('uniform highp sampler2DArray uArmorNormals;')
    expect(head).toContain('texelFetch(uArmorTable, ivec2(i, int(vArmorRow + 0.5)), 0)')
    expect(head).toContain('texture(uArmorMask0, vec3(vArmorUv, ARMOR_TEXEL(51).y))')
    for (const gone of ['uniform vec4 uPaint[', 'uniform vec4 uArmorHas', 'uniform vec4 uPaintGlobal', 'uniform vec2 uPaintOffset', 'texture2D(']) expect(head).not.toContain(gone)
    // The gradients stay the session's own array.
    expect(head).toContain('uniform highp sampler2DArray uArmorGradients;')
  })

  it('is the paint shader\'s math: mapped back onto its uniforms, the body is the same text', () => {
    const head = mergedFragmentHead() as string
    expect(bodyOf(back(head))).toBe(bodyOf(ARMOR_FRAGMENT_HEAD))
  })

  it('refuses a head that no longer has the expected shape', () => {
    expect(() => deriveFragmentHead(ARMOR_FRAGMENT_HEAD.replace('uniform vec4 uArmorHas;', 'uniform vec4 uArmorFlags;'))).toThrow()
  })
})

describe('mergedArmorMaterial', () => {
  const base = () => armorMaterial(new THREE.MeshStandardMaterial({ roughnessMap: new THREE.Texture(), metalnessMap: new THREE.Texture() }), {
    maps: { asg: null, mask0: null, mask1: null }, paint: packPaint(neutralPaint(), () => undefined, () => {}), gradients: GRADIENTS,
  })

  it('one program key for every merged material, whatever it reads', () => {
    const a = mergedArmorMaterial(base(), input()) as THREE.MeshStandardMaterial
    const b = mergedArmorMaterial(base(), input(new THREE.Texture())) as THREE.MeshStandardMaterial
    expect(a.customProgramCacheKey()).toBe(MERGED_PROGRAM_KEY)
    expect(b.customProgramCacheKey()).toBe(MERGED_PROGRAM_KEY)
    expect(a.userData[MERGED_FLAG]).toBe(true)
    expect(a.userData.armorUniforms).toBeUndefined()
  })

  it('patches three\'s chunks as the paint shader does, plus the row; binds the arrays\' shared uniforms', () => {
    const inp = input()
    const merged = mergedArmorMaterial(base(), inp) as THREE.MeshStandardMaterial
    const m = shader()
    merged.onBeforeCompile(m as never, {} as THREE.WebGLRenderer)
    const p = shader()
    base().onBeforeCompile(p as never, {} as THREE.WebGLRenderer)
    for (const chunk of ['map_fragment', 'roughnessmap_fragment', 'metalnessmap_fragment', 'emissivemap_fragment']) {
      const line = (s: string) => s.slice(s.indexOf(`#include <${chunk}>`)).split('#include')[1]
      expect(line(m.fragmentShader)).toBe(line(p.fragmentShader))
    }
    expect(m.vertexShader).toContain('vArmorUv = armorUv;\nvArmorRow = armorRow;')
    expect(m.vertexShader).toContain('attribute float armorRow;')
    expect(m.uniforms.uArmorAsg).toBe(inp.arrays.asg)
    expect(m.uniforms.uArmorMask1).toBe(inp.arrays.mask1)
    expect(m.uniforms.uArmorMask0.value).toBeNull()
    expect(m.uniforms.uArmorGradients).toBe(GRADIENTS)
    expect(m.uniforms.uArmorTable.value).toBe(inp.table)
    // The roughness and metalness factors are the paint's: their maps are dropped.
    expect([merged.roughnessMap, merged.metalnessMap, merged.map]).toEqual([null, null, null])
  })

  it('a normal map: three\'s tangent-space chunk from the array, the stand-in carries the map\'s transform and channel', () => {
    const map = new THREE.Texture()
    map.repeat.set(2, 3)
    map.offset.set(0.25, 0.5)
    map.updateMatrix()
    const merged = mergedArmorMaterial(base(), input(map)) as THREE.MeshStandardMaterial
    const standIn = merged.normalMap as THREE.Texture
    expect(standIn).not.toBe(map)
    expect(standIn.matrix.elements).toEqual(map.matrix.elements)
    expect(standIn.channel).toBe(map.channel)
    const m = shader()
    merged.onBeforeCompile(m as never, {} as THREE.WebGLRenderer)
    expect(m.fragmentShader).not.toContain('#include <normal_fragment_maps>')
    expect(m.fragmentShader).toContain('vec3 mapN = tangentNormal( texture( uArmorNormals, vec3( vNormalMapUv, ARMOR_TEXEL(51).w ) ).xyz );')
    expect(mergedFragmentHead()).toContain('vec3 tangentNormal( vec3 s )')
    expect(m.fragmentShader).toContain('mapN.xy *= ARMOR_TEXEL(50).zw;')
    expect(m.fragmentShader).toContain('normal = normalize( tbn * mapN );')
  })
})
