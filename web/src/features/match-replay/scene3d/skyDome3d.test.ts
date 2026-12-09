// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { EMISSION_ALPHA } from './emissionMark3d'
import {
  createSkyDome, disposeSkyDome, isSkyDome, rgb9e5Texture, setSkyDomeMeter, SHADER_BASE, SHADER_FORWARD,
  SHADER_NEBULA, SHADER_UNLIT, SHADER_UV_OFFSET, skyDomeDrawn, skyDomeMeterMaterials, skyDomeOf, type SkyDomeData,
} from './skyDome3d'

const common = {
  colorMapTint: [1, 1, 1], colorMapTransform: [1, 1, 0.15, 0], colorMapIntensity: 1.3, primarySunColor: [1, 1, 1],
  skyColorPosZ: [1, 1, 1], skyIntensity: 1, staticTint: [1, 1, 1], staticTintIntensity: 0, distortion: [0.01, 0.01, 0.005],
}
const forward = {
  ...common, colorMapIntensity: 0, colorMapTransform: [1, 1, 0.42, 0.04], emissiveColor: [1, 1, 1],
  emissiveMapTransform: [1, 1, 0.42, 0.04], emissiveIntensity: 15, transparency: 1, depthFadeRange: 1, vertexAlphaMultiplicative: 1,
}

/** Live Fire's dome as the GLB publishes it (himap glb_ciel_objet.go), parts in the mode's order. */
function liveFire(): Record<string, unknown> {
  return {
    levelupSkyDome: {
      object: 'e64f24b8', frame: 'local', position: 0, uv: 1,
      parts: [
        { material: '1ab64509', shader: SHADER_FORWARD, blend: 3, indices: 2, emissiveMap: '31d02b31', constants: forward },
        { material: '5e78b99a', shader: SHADER_FORWARD, blend: 3, indices: 3, colorMap: '831dfe10', constants: { ...forward, colorMapIntensity: 0.422, emissiveColor: [0, 0, 0], emissiveIntensity: 1 } },
        { material: '72db3b40', shader: SHADER_BASE, blend: 0, indices: 4, colorMap: 'f7de74a9', constants: common },
      ],
      textures: {
        '31d02b31': { bufferView: 7, width: 2048, height: 1024, levels: 12, format: 'rgb9e5', max: 1.05 },
        'f7de74a9': { bufferView: 8, width: 1024, height: 512, levels: 11, format: 'rgb9e5', max: 34272 },
        '831dfe10': { texture: 5, width: 512, height: 512, srgb: true },
      },
    },
    levelupSky: { atmosphere: { rayleighScale: 0, mieScale: 0 } },
  }
}

describe('skyDomeOf', () => {
  it('reads Live Fire\'s dome: three parts, their maps and constants', () => {
    const d = skyDomeOf(liveFire())
    expect(d).not.toBeNull()
    expect(d!.parts.map((p) => [p.shader, p.colorMap, p.emissiveMap])).toEqual([
      [SHADER_FORWARD, null, '31d02b31'], [SHADER_FORWARD, '831dfe10', null], [SHADER_BASE, 'f7de74a9', null],
    ])
    expect(d!.parts[0].constants.emissiveIntensity).toBe(15)
    expect(d!.parts[2].constants.emissiveIntensity).toBe(0)
    expect(d!.textures['31d02b31']).toEqual({ kind: 'rgb9e5', bufferView: 7, width: 2048, height: 1024, levels: 12 })
    expect(d!.textures['831dfe10']).toEqual({ kind: 'image', texture: 5, srgb: true })
  })

  it('refuses a dome it cannot draw as the game does', () => {
    expect(skyDomeOf(null)).toBeNull()
    expect(skyDomeOf({})).toBeNull()
    const unknownShader = liveFire()
    ;(unknownShader.levelupSkyDome as { parts: Array<{ shader: string }> }).parts[1].shader = 'deadbeef'
    expect(skyDomeOf(unknownShader)).toBeNull()
    const noConstants = liveFire()
    delete (noConstants.levelupSkyDome as { parts: Array<{ constants?: unknown }> }).parts[0].constants
    expect(skyDomeOf(noConstants)).toBeNull()
    const missingTexture = liveFire()
    delete (missingTexture.levelupSkyDome as { textures: Record<string, unknown> }).textures['31d02b31']
    expect(skyDomeOf(missingTexture)).toBeNull()
    const badLevels = liveFire()
    ;(badLevels.levelupSkyDome as { textures: Record<string, { levels: number }> }).textures['f7de74a9'].levels = 0
    expect(skyDomeOf(badLevels)).toBeNull()
  })
})

describe('skyDomeDrawn', () => {
  it('draws any readable dome, whatever the atmosphere (the atmosphere goes over it)', () => {
    const extras = liveFire()
    expect(skyDomeDrawn(extras, skyDomeOf(extras))).toBe(true)
    expect(skyDomeDrawn({ ...extras, levelupSky: { atmosphere: { rayleighScale: 80, mieScale: 1 } } }, skyDomeOf(extras))).toBe(true)
    expect(skyDomeDrawn({ ...extras, levelupSky: undefined }, skyDomeOf(extras))).toBe(true)
    expect(skyDomeDrawn(extras, null)).toBe(false)
  })
})

/** Outlook's dome ed4c515b (fo13_frost) with its materials' constants (sky-radiance.md section 6). */
function outlook(): Record<string, unknown> {
  const bracket = { primarySunColor: [1, 1, 1], skyColorPosZ: [1, 1, 1], skyIntensity: 1, staticTint: [1, 1, 1], staticTintIntensity: 0, distortion: [0, 0, 0] }
  const fwd = { emissiveColor: [1, 1, 1], emissiveMapTransform: [8, 8, 0, 0], emissiveIntensity: 0.863, transparency: 1, depthFadeRange: 0, vertexAlphaMultiplicative: 0 }
  return {
    levelupSkyDome: {
      object: 'ed4c515b', frame: 'local', position: 0, uv: 1,
      parts: [
        { material: 'd45404c1', shader: SHADER_UNLIT, blend: 1, indices: 2, colorMap: 'aaaaaaaa', constants: {
          colorMapTint: [1, 1, 1], colorMapTransform: [1, 1, 0, 0], colorMapIntensity: 5, primarySunColor: [0, 0, 0], skyColorPosZ: [0, 0, 0],
          skyIntensity: 0, staticTint: [0, 0, 0], staticTintIntensity: 0, distortion: [0, 0, 0], emissiveColor: [0, 0, 0],
          emissiveMapTransform: [1, 1, 0, 0], emissiveIntensity: 1, transparency: 1, depthFadeRange: 0, vertexAlphaMultiplicative: 0,
          scrollRate: [0, 0], lightingIntensityMultiplier: 5.5 } },
        { material: 'bec89bee', shader: SHADER_UV_OFFSET, blend: 1, indices: 3, colorMap: 'bbbbbbbb', emissiveMap: 'bbbbbbbb', uvOffsetMap: 'cccccccc', constants: {
          ...bracket, ...fwd, colorMapTint: [1, 1, 1], colorMapTransform: [8, 8, 0, 0], colorMapIntensity: 5,
          uvOffsetMapTransform: [1, 1, 0, 0], uvOffsetSpeed: [0.01, 0.01], uvOffsetIntensity: 0.005 } },
        { material: 'ecd72dbd', shader: SHADER_NEBULA, blend: 9, indices: 4, colorMap: 'dddddddd', constants: {
          ...bracket, ...fwd, colorMapTint: [1, 1, 1], colorMapTransform: [1, 1, 0, 0], colorMapIntensity: 1, emissiveColor: [0, 0, 0], emissiveIntensity: 1,
          uvOffsetMapTransform: [1, 1, 0, 0], uvOffsetSpeed: [0.01, 0.01], uvOffsetIntensity: 0.005 } },
      ],
      textures: {
        aaaaaaaa: { texture: 1, width: 1024, height: 512, srgb: true },
        bbbbbbbb: { texture: 2, width: 512, height: 512, srgb: true },
        cccccccc: { texture: 3, width: 256, height: 256, srgb: false },
        dddddddd: { texture: 4, width: 256, height: 256, srgb: true },
      },
    },
    levelupSky: { atmosphere: { rayleighScale: 80, mieScale: 1 } },
  }
}

describe('the Forge canvas dome (Outlook)', () => {
  it('reads the unlit and uv offset layers and leaves the NebulaIntensity layer out', () => {
    const d = skyDomeOf(outlook())!
    expect(d.parts.map((p) => [p.shader, p.colorMap, p.emissiveMap, p.uvOffsetMap])).toEqual([
      [SHADER_UNLIT, 'aaaaaaaa', null, null], [SHADER_UV_OFFSET, 'bbbbbbbb', 'bbbbbbbb', 'cccccccc'],
    ])
    expect(d.parts[0].constants.lightingIntensityMultiplier).toBe(5.5)
    expect(d.parts[1].constants.uvOffsetIntensity).toBe(0.005)
    expect(d.textures.dddddddd).toBeUndefined()
  })

  it('draws the NebulaIntensity layer once the dwsg publishes it, src x src alpha added', () => {
    const extras = outlook()
    ;(extras.levelupSky as { atmosphere: Record<string, number> }).atmosphere.nebulaIntensity = 1
    const info = skyDomeOf(extras)!
    expect(info.parts.map((p) => p.shader)).toEqual([SHADER_UNLIT, SHADER_UV_OFFSET, SHADER_NEBULA])
    expect(info.parts[2].constants.nebulaIntensity).toBe(1)
    const position = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 0]), 3)
    const uv = new THREE.BufferAttribute(new Float32Array(6), 2)
    const idx = () => new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1)
    const textures = new Map<string, THREE.Texture>(['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'].map((k) => [k, new THREE.Texture()]))
    const dome = createSkyDome({ info, position, uv, indices: [idx(), idx(), idx()], textures }, new THREE.Vector3(), new THREE.Vector3())
    const neb = (dome.children[2] as THREE.Mesh).material as THREE.ShaderMaterial
    expect(neb.defines.NEBULA).toBe('')
    expect(neb.defines.EMISSION_MARK).toBeUndefined()
    expect([neb.blendSrc, neb.blendDst]).toEqual([THREE.SrcAlphaFactor, THREE.OneFactor])
    expect(neb.uniforms.nebulaIntensity.value).toBe(1)
    disposeSkyDome(dome)
  })

  it('adds both layers, unlit and uv offset programs, meters the unlit one times its multiplier', () => {
    const info = skyDomeOf(outlook())!
    const position = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 0]), 3)
    const uv = new THREE.BufferAttribute(new Float32Array(6), 2)
    const idx = () => new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1)
    const textures = new Map<string, THREE.Texture>([['aaaaaaaa', new THREE.Texture()], ['bbbbbbbb', new THREE.Texture()], ['cccccccc', new THREE.Texture()]])
    const dome = createSkyDome({ info, position, uv, indices: [idx(), idx()], textures }, new THREE.Vector3(), new THREE.Vector3())
    const [unlit, offset] = (dome.children as THREE.Mesh[]).map((m) => m.material as THREE.ShaderMaterial)
    expect(unlit.defines).toEqual({ FORWARD: '', UNLIT: '', EMISSION_MARK: '', HAS_COLOR_MAP: '' })
    expect(offset.defines).toEqual({ FORWARD: '', EMISSION_MARK: '', HAS_COLOR_MAP: '', HAS_EMISSIVE_MAP: '', HAS_UV_OFFSET_MAP: '' })
    for (const m of [unlit, offset]) {
      expect(m.blending).toBe(THREE.CustomBlending)
      expect([m.blendSrc, m.blendDst]).toEqual([THREE.OneFactor, THREE.OneFactor])
    }
    const meters = skyDomeMeterMaterials(dome) as THREE.ShaderMaterial[]
    expect(meters.map((m) => m.blending)).toEqual([THREE.AdditiveBlending, THREE.AdditiveBlending])
    expect(meters[0].uniforms.lightingIntensityMultiplier.value).toBe(5.5)
    disposeSkyDome(dome)
  })
})
describe('rgb9e5Texture', () => {
  it('slices the packed mip levels, level 0 first, and keeps the file\'s mips', () => {
    const words = new Uint32Array(4 * 2 + 2 + 1)
    words.forEach((_, i) => { words[i] = i })
    const t = rgb9e5Texture(words.buffer, 4, 2, 3)
    expect(t.format).toBe(THREE.RGBFormat)
    expect(t.type).toBe(THREE.UnsignedInt5999Type)
    expect(t.generateMipmaps).toBe(false)
    expect(t.minFilter).toBe(THREE.LinearMipmapLinearFilter)
    const mips = t.mipmaps as unknown as Array<{ data: Uint32Array; width: number; height: number }>
    expect(mips.map((m) => [m.width, m.height, m.data[0]])).toEqual([[4, 2, 0], [2, 1, 8], [1, 1, 10]])
  })

  it('refuses a view shorter than its levels', () => {
    expect(() => rgb9e5Texture(new Uint32Array(9).buffer, 4, 2, 3)).toThrow()
  })
})

function domeData(): SkyDomeData {
  const info = skyDomeOf(liveFire())!
  const position = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 4669, 0, 0, 0, 3080, 0, 0, 0, -4669]), 3)
  const uv = new THREE.BufferAttribute(new Float32Array(8), 2)
  const idx = () => new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1)
  const textures = new Map<string, THREE.Texture>([
    ['31d02b31', rgb9e5Texture(new Uint32Array(1).buffer, 1, 1, 1)],
    ['f7de74a9', rgb9e5Texture(new Uint32Array(1).buffer, 1, 1, 1)],
    ['831dfe10', new THREE.Texture()],
  ])
  return { info, position, uv, indices: [idx(), idx(), idx()], textures }
}

describe('createSkyDome', () => {
  it('draws the base first, then the panorama and the cards, inside the far plane', () => {
    const dome = createSkyDome(domeData(), new THREE.Vector3(2.29, 2.56, 3), new THREE.Vector3(8, 7.28, 6.43))
    expect(isSkyDome(dome)).toBe(true)
    const meshes = dome.children as THREE.Mesh[]
    expect(meshes.map((m) => m.name)).toEqual([`skyDome:${SHADER_BASE}:2`, `skyDome:${SHADER_FORWARD}:0`, `skyDome:${SHADER_FORWARD}:1`])
    expect(meshes.map((m) => m.renderOrder)).toEqual([-1003, -1002, -1001])
    const base = meshes[0].material as THREE.ShaderMaterial
    const pano = meshes[1].material as THREE.ShaderMaterial
    expect(base.transparent).toBe(false)
    expect(base.defines).toEqual({ EMISSION_MARK: '', HAS_COLOR_MAP: '' })
    expect(base.fragmentShader).toContain(`gl_FragColor.a = ${EMISSION_ALPHA.toFixed(1)}`)
    expect(pano.defines).toEqual({ FORWARD: '', HAS_EMISSIVE_MAP: '' })
    expect(pano.blendSrcAlpha).toBe(THREE.ZeroFactor)
    expect(pano.blendDstAlpha).toBe(THREE.OneFactor)
    expect(pano.uniforms.emissiveIntensity.value).toBe(15)
    expect((pano.uniforms.pvSunIntensity.value as THREE.Vector3).toArray()).toEqual([8, 7.28, 6.43])
    // Behind the map: depth-tested at the far plane, never writing depth (the panorama blends,
    // so it draws after the opaque map and must not paint over it).
    for (const m of [base, pano]) {
      expect(m.depthTest).toBe(true)
      expect(m.depthFunc).toBe(THREE.LessEqualDepth)
      expect(m.depthWrite).toBe(false)
      expect(m.vertexShader).toContain('gl_Position.z = gl_Position.w')
    }
    expect(meshes[0].scale.x * 4669).toBeLessThanOrEqual(300 + 1e-6)
    disposeSkyDome(dome)
  })

  it('meters the forward layers at lumH(L) with their coverage, the base hidden', () => {
    const dome = createSkyDome(domeData(), new THREE.Vector3(), new THREE.Vector3())
    const meshes = dome.children as THREE.Mesh[]
    const meters = skyDomeMeterMaterials(dome)
    expect(meters).toHaveLength(2)
    for (const m of meters) expect((m as THREE.ShaderMaterial).fragmentShader).toContain('vec3(0.3086, 0.6094, 0.0820)')
    setSkyDomeMeter(dome, true)
    expect(meshes[0].visible).toBe(false)
    expect(meters).toContain(meshes[1].material)
    expect(meters).toContain(meshes[2].material)
    setSkyDomeMeter(dome, false)
    expect(meshes[0].visible).toBe(true)
    expect(meters).not.toContain(meshes[1].material)
    expect(skyDomeMeterMaterials(null)).toEqual([])
    expect(skyDomeMeterMaterials(new THREE.Group())).toEqual([])
  })
})
