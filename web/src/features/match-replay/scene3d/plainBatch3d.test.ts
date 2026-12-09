// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { setMeterGlow } from './emitterMeter3d'
import { injectPlainRows, plainCandidate, planPlainDraws, ROW_WIDTH, writePlainRows, type PlainFacts } from './plainBatch3d'
import { setLiveProbeAtlas } from './probeAtlas3d'
import type { ProbeAtlas } from './probeAtlas3d'

/** A decoded picture of `size` texels a side (what `textureFacts` reads). */
function picture(size = 4): THREE.Texture {
  return new THREE.Texture({ width: size, height: size } as unknown as HTMLImageElement)
}

/** A plain opaque lit surface as mapModel's plain surfaces are: a color map and an emissive map, flat. */
function plainMaterial(map: THREE.Texture, emissiveMap: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: new THREE.Color(1, 1, 1), flatShading: true })
}

/** One indexed quad geometry with position and uv (the layout every plain surface shares). */
function quadGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3))
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2))
  g.setIndex([0, 1, 2, 2, 1, 3])
  return g
}

function surface(opts: { mapChannel?: number; emChannel?: number; probe?: unknown; reflection?: number; envMap?: THREE.Texture; slot?: number } = {}): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const map = picture()
  const emissiveMap = picture()
  if (opts.mapChannel !== undefined) map.channel = opts.mapChannel
  if (opts.emChannel !== undefined) emissiveMap.channel = opts.emChannel
  const material = plainMaterial(map, emissiveMap)
  if (opts.envMap !== undefined) material.envMap = opts.envMap
  const tag = {} as Record<string, unknown>
  if (opts.probe !== undefined) tag.__probe = opts.probe
  if (opts.reflection !== undefined) tag.__reflection = opts.reflection
  if (opts.slot !== undefined) tag.__slot = opts.slot
  material.userData = tag
  return new THREE.Mesh(quadGeometry(), material)
}

const facts: PlainFacts = {
  probeOf: (m) => (m.userData as Record<string, unknown>).__probe ?? null,
  reflectionOf: (m) => ((m.userData as Record<string, unknown>).__reflection as number | undefined) ?? 0,
  slotOf: (m) => ((m.userData as Record<string, unknown>).__slot as number | undefined) ?? -1,
}

/** A live probe atlas stand-in: its target's texture is what `reflect` sets as the members' envMap. */
const fakeAtlas = { target: { texture: new THREE.Texture({ width: 4096, height: 512 } as unknown as HTMLImageElement) }, tiles: [0, 1, 2].map(() => ({ x: 0, y: 0, width: 336, height: 256, maxMip: 6 })) } as unknown as ProbeAtlas

describe('plainCandidate', () => {
  it('takes a minimal valid mesh', () => {
    expect(plainCandidate(surface())).toBe(true)
  })

  it('rejects the materials and geometry that must keep their own draw', () => {
    const transparent = surface(); (transparent.material as THREE.MeshStandardMaterial).transparent = true
    expect(plainCandidate(transparent)).toBe(false)
    const normal = surface(); (normal.material as THREE.MeshStandardMaterial).normalMap = picture()
    expect(plainCandidate(normal)).toBe(false)
    const armor = surface(); (armor.material as THREE.MeshStandardMaterial).userData.armorUniforms = {}
    expect(plainCandidate(armor)).toBe(false)
    const noEmissive = surface(); (noEmissive.material as THREE.MeshStandardMaterial).emissiveMap = null
    expect(plainCandidate(noEmissive)).toBe(false)
    const macro = surface(); macro.geometry.setAttribute('cMacro', new THREE.BufferAttribute(new Float32Array(4), 1))
    expect(plainCandidate(macro)).toBe(false)
    const unindexed = surface(); (unindexed.geometry as THREE.BufferGeometry).index = null
    expect(plainCandidate(unindexed)).toBe(false)
  })
})

describe('planPlainDraws', () => {
  it('groups two valid meshes under one parent with equal state', () => {
    const node = new THREE.Group()
    const a = surface()
    const b = surface()
    node.add(a, b)
    const draws = planPlainDraws([a, b], facts)
    expect(draws.find((d) => d.meshes.length === 2)?.meshes).toEqual([a, b])
  })

  it('keeps apart surfaces of different parents', () => {
    const [n1, n2] = [new THREE.Group(), new THREE.Group()]
    const a = surface(); n1.add(a)
    const b = surface(); n2.add(b)
    expect(planPlainDraws([a, b], facts).every((d) => d.meshes.length === 1)).toBe(true)
  })

  it('keeps apart surfaces with a different reflection probe', () => {
    const node = new THREE.Group()
    const a = surface({ probe: {} })
    const b = surface({ probe: {} })
    node.add(a, b)
    expect(planPlainDraws([a, b], facts).every((d) => d.meshes.length === 1)).toBe(true)
  })

  it('keeps apart surfaces with a different level-reflection value', () => {
    const node = new THREE.Group()
    const a = surface({ reflection: 0 })
    const b = surface({ reflection: 3 })
    node.add(a, b)
    expect(planPlainDraws([a, b], facts).every((d) => d.meshes.length === 1)).toBe(true)
  })

  it('keeps apart surfaces with a different emissive map channel', () => {
    const node = new THREE.Group()
    const a = surface({ emChannel: 0 })
    const b = surface({ emChannel: 2 })
    node.add(a, b)
    expect(planPlainDraws([a, b], facts).every((d) => d.meshes.length === 1)).toBe(true)
  })

  it('merges two candidates that differ only in probe (both atlas) into one draw', () => {
    setLiveProbeAtlas(fakeAtlas)
    try {
      const node = new THREE.Group()
      const a = surface({ probe: {}, reflection: 0, envMap: fakeAtlas.target.texture, slot: 0 })
      const b = surface({ probe: { other: true }, reflection: 1, envMap: fakeAtlas.target.texture, slot: 2 })
      node.add(a, b)
      const draws = planPlainDraws([a, b], facts)
      expect(draws).toHaveLength(1)
      expect(draws[0].meshes).toEqual([a, b])
    } finally {
      setLiveProbeAtlas(null)
    }
  })

  it('never shares a draw between an atlas member and a non-atlas member', () => {
    setLiveProbeAtlas(fakeAtlas)
    try {
      const node = new THREE.Group()
      const atlas = surface({ probe: {}, envMap: fakeAtlas.target.texture, slot: 0 })
      const own = surface({ probe: {}, envMap: new THREE.Texture({ width: 4, height: 4 } as unknown as HTMLImageElement) })
      node.add(atlas, own)
      expect(planPlainDraws([atlas, own], facts).every((d) => d.meshes.length === 1)).toBe(true)
    } finally {
      setLiveProbeAtlas(null)
    }
  })
})

describe('writePlainRows', () => {
  it('writes color, layers, emissive x intensity, roughness, metalness, the probe slot, and both uv transforms', () => {
    const mesh = surface({ slot: 3 })
    const m = mesh.material
    m.color.setRGB(2, 1, 0.5)
    m.emissive.setRGB(0.8, 0.4, 0.2)
    m.emissiveIntensity = 2
    m.roughness = 0.7
    m.metalness = 0.3
    const map = m.map as THREE.Texture
    const emissiveMap = m.emissiveMap as THREE.Texture
    map.offset.set(0.25, 0.5)
    emissiveMap.offset.set(0.1, 0.9)
    const colorLayerOf = new Map<THREE.Source, number>([[map.source, 0]])
    const emissiveLayerOf = new Map<THREE.Source, number>([[emissiveMap.source, 1]])
    const data = new Float32Array(ROW_WIDTH * 4)
    const bucket = { data, members: [mesh], colorLayerOf, emissiveLayerOf }
    expect(writePlainRows(bucket, facts)).toBe(true)
    // Texel 0: color rgb and the color picture's layer (stored float32, so fround the expected too).
    expect([...data.slice(0, 4)]).toEqual([Math.fround(2), Math.fround(1), Math.fround(0.5), 0])
    // Texel 1: emissive times intensity and the emissive picture's layer.
    expect([...data.slice(4, 8)]).toEqual([Math.fround(0.8 * 2), Math.fround(0.4 * 2), Math.fround(0.2 * 2), 1])
    // Texel 2: roughness, metalness, the probe slot (texel 2's spare channel, element 10), then the
    // exposure-meter factor (element 11, emitterMeter3d: 1 for a material that carries none).
    expect([...data.slice(8, 12)]).toEqual([Math.fround(0.7), Math.fround(0.3), Math.fround(3), 1])
    const noSlot = surface()
    setMeterGlow(noSlot.material, 31.25)
    const data2 = new Float32Array(ROW_WIDTH * 4)
    expect(writePlainRows({ data: data2, members: [noSlot], colorLayerOf, emissiveLayerOf }, facts)).toBe(true)
    expect(data2[10]).toBe(Math.fround(-1))
    expect(data2[11]).toBe(31.25)
    // Texels 3-5: the color map's three columns; texels 6-8: the emissive map's three columns.
    // writePlainRows already refreshed the matrices (matrixAutoUpdate). Compared by value, not by the sign of a
    // zero: a rotation term at zero rotation yields -0 in one derivation and +0 in the other, both the same value.
    const colorCols = [0, 3, 6].map((s) => [...map.matrix.elements.slice(s, s + 3)])
    const emissiveCols = [0, 3, 6].map((s) => [...emissiveMap.matrix.elements.slice(s, s + 3)])
    const col = (base: number, expected: number[]) => { for (let k = 0; k < 3; k++) expect(Math.abs(data[base + k] - expected[k])).toBeLessThan(1e-6) }
    col(12, colorCols[0]); col(16, colorCols[1]); col(20, colorCols[2])
    col(24, emissiveCols[0]); col(28, emissiveCols[1]); col(32, emissiveCols[2])
  })

  it('returns false when nothing changed, and true after the animator writes', () => {
    const mesh = surface()
    const data = new Float32Array(ROW_WIDTH * 4)
    const bucket = {
      data,
      members: [mesh],
      colorLayerOf: new Map([[ (mesh.material.map as THREE.Texture).source, 0 ]]),
      emissiveLayerOf: new Map([[ (mesh.material.emissiveMap as THREE.Texture).source, 0 ]]),
    }
    expect(writePlainRows(bucket, facts)).toBe(true)
    expect(writePlainRows(bucket, facts)).toBe(false)
    mesh.material.emissive.setRGB(0, 0.5, 0)
    expect(writePlainRows(bucket, facts)).toBe(true)
    // A change of the member's probe slot is a change of the row.
    ;(mesh.material.userData as Record<string, unknown>).__slot = 7
    expect(writePlainRows(bucket, facts)).toBe(true)
  })
})

describe('injectPlainRows', () => {
  it("rewrites three's standard (physical) shader at every line it replaces", () => {
    const shader = { vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader }
    expect(injectPlainRows(shader)).toBe(true)
    expect(shader.vertexShader).toContain('uniform highp sampler2D uPlainRows;')
    expect(shader.vertexShader).toContain('vMapUv = ( plainColorTransform * vec3( MAP_UV, 1 ) ).xy;')
    expect(shader.vertexShader).toContain('vEmissiveMapUv = ( plainEmissiveTransform * vec3( EMISSIVEMAP_UV, 1 ) ).xy;')
    expect(shader.fragmentShader).toContain('uniform highp sampler2DArray uPlainMap;')
    expect(shader.fragmentShader).toContain('texture( uPlainEmissive, vec3( vEmissiveMapUv, plainRow1.w ) )')
    // The probe slot per fragment: PROBE_SLOT_OVERRIDE so the atlas chunk reads the row, not the
    // merged material's own uProbeSlot (a draw may hold members of different probes); NEAREST_SLOT
    // in the row makes the chunk pick the nearest captured probe per fragment.
    expect(shader.fragmentShader).toContain('#define PROBE_SLOT_OVERRIDE')
    expect(shader.fragmentShader).toContain('float probeSlotRaw() { return texelFetch( uPlainRows, ivec2( 2, int( vPlainRow + 0.5 ) ), 0 ).z; }')
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(shader.fragmentShader).not.toContain('#include <emissivemap_fragment>')
    expect(shader.fragmentShader).not.toContain('vec4 diffuseColor = vec4( diffuse, opacity );')
  })

  it('returns false and leaves both strings unchanged when a line it replaces is missing', () => {
    const v = THREE.ShaderLib.physical.vertexShader
    const f = THREE.ShaderLib.physical.fragmentShader.replace('#include <emissivemap_fragment>', '')
    const shader = { vertexShader: v, fragmentShader: f }
    expect(injectPlainRows(shader)).toBe(false)
    expect(shader.vertexShader).toBe(v)
    expect(shader.fragmentShader).toBe(f)
  })
})
