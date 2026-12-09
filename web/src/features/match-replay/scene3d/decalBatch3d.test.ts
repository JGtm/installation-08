// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BAKED_TOKEN } from './bakedLightShader'
import {
  batchDecalPrints, DECAL_BATCH_NAME, DECAL_PRINT_KEY, decalCandidate, decalRowsToken, injectDecalRows, overlapPairs, planDecalDraws, ROW_WIDTH, writeDecalRows,
  type DecalFacts,
} from './decalBatch3d'
import { guardMaterial } from './lighting'
import { decalPrintMaterial } from './mapModel'
import { drawnBy } from './surfaceProbe3d'

/** A decoded picture of `size` texels a side (what `textureFacts` reads). */
function picture(size = 4): THREE.Texture {
  return new THREE.Texture({ width: size, height: size } as unknown as HTMLImageElement)
}

/** A decal print as mapModel makes it (`decalPrintMaterial`), from a glTF source with a color map and, by default, a normal map. */
function print(opts: { map?: THREE.Texture; normalMap?: THREE.Texture | null; color?: [number, number, number]; opacity?: number } = {}): THREE.MeshStandardMaterial {
  const source = new THREE.MeshStandardMaterial({ map: opts.map ?? picture(), normalMap: opts.normalMap === undefined ? picture() : opts.normalMap })
  if (opts.color) source.color.setRGB(...opts.color)
  if (opts.opacity !== undefined) source.opacity = opts.opacity
  return decalPrintMaterial(source, true, new Map())
}

/** One shared vertex buffer (as a map GLB's primitives share theirs): quads along x, 4 vertices each, 40 u apart. */
function sharedBuffer(quads: number) {
  const p: number[] = []
  const t: number[] = []
  for (let q = 0; q < quads; q++) {
    const x = q * 40
    p.push(x, 0, 0, x + 1, 0, 0, x, 1, 0, x + 1, 1, 0)
    t.push(0, 0, 1, 0, 0, 1, 1, 1)
  }
  return { position: new THREE.BufferAttribute(new Float32Array(p), 3), uv: new THREE.BufferAttribute(new Float32Array(t), 2) }
}

function surface(buffer: ReturnType<typeof sharedBuffer>, quad: number, material: THREE.MeshStandardMaterial): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', buffer.position)
  g.setAttribute('uv', buffer.uv)
  const v = quad * 4
  g.setIndex([v, v + 1, v + 2, v + 2, v + 1, v + 3])
  return new THREE.Mesh(g, material)
}

const facts: DecalFacts = {
  probeOf: (m) => (m.userData as Record<string, unknown>).__probe ?? null,
  reflectionOf: () => 0,
  slotOf: (m) => ((m.userData as Record<string, unknown>).__slot as number | undefined) ?? -1,
}

afterEach(() => {
  delete window.__it3dDecalBatches
})

describe('decalCandidate', () => {
  const buffer = sharedBuffer(1)

  it('takes a marked decal print, with or without its normal map', () => {
    expect(decalCandidate(surface(buffer, 0, print()))).toBe(true)
    expect(decalCandidate(surface(buffer, 0, print({ normalMap: null })))).toBe(true)
  })

  it('selects by the mark only: the same material without it is left alone', () => {
    const unmarked = print()
    unmarked.userData = {}
    expect(decalCandidate(surface(buffer, 0, unmarked))).toBe(false)
    // The stencil decal (alphaMap, no map) carries no mark.
    const stencil = new THREE.MeshStandardMaterial({ alphaMap: picture(), transparent: true, depthWrite: false })
    expect(decalCandidate(surface(buffer, 0, stencil))).toBe(false)
  })

  it('rejects a marked material or geometry that must keep its own draw', () => {
    expect(decalCandidate(surface(buffer, 0, Object.assign(print(), { depthWrite: true })))).toBe(false)
    expect(decalCandidate(surface(buffer, 0, Object.assign(print(), { map: null })))).toBe(false)
    expect(decalCandidate(surface(buffer, 0, Object.assign(print(), { normalMapType: THREE.ObjectSpaceNormalMap })))).toBe(false)
    expect(decalCandidate(surface(buffer, 0, Object.assign(print(), { emissiveMap: picture() })))).toBe(false)
    const unindexed = surface(buffer, 0, print())
    unindexed.geometry.index = null
    expect(decalCandidate(unindexed)).toBe(false)
    const hidden = surface(buffer, 0, print())
    hidden.visible = false
    expect(decalCandidate(hidden)).toBe(false)
  })
})

describe('planDecalDraws', () => {
  it('groups across materials and pictures, and keeps the given order', () => {
    const buffer = sharedBuffer(2)
    const node = new THREE.Group()
    const a = surface(buffer, 0, print())
    const b = surface(buffer, 0, print())
    const c = surface(buffer, 0, print())
    node.add(c, a, b)
    // The members keep the caller's order (its scene order), not the node's children order.
    expect(planDecalDraws([a, b, c], facts, 0).find((d) => d.meshes.length === 3)?.meshes).toEqual([a, b, c])
  })

  it('separates a different render state, cell, parent, render order, picture size or normal map', () => {
    const buffer = sharedBuffer(2)
    const [n1, n2] = [new THREE.Group(), new THREE.Group()]
    const a = surface(buffer, 0, print())
    const b = surface(buffer, 0, print())
    const state = surface(buffer, 0, Object.assign(print(), { polygonOffsetUnits: -2 }))
    const side = surface(buffer, 0, Object.assign(print(), { side: THREE.FrontSide }))
    const far = surface(buffer, 1, print()) // 40 u away: another 16 u cell
    const other = surface(buffer, 0, print())
    const order = surface(buffer, 0, print())
    order.renderOrder = 1
    const size = surface(buffer, 0, print({ map: picture(8) }))
    const flat = surface(buffer, 0, print({ normalMap: null }))
    n1.add(a, b, state, side, far, order, size, flat)
    n2.add(other)
    const draws = planDecalDraws([a, b, state, side, far, other, order, size, flat], facts, 16)
    expect(draws.find((d) => d.meshes.length > 1)?.meshes).toEqual([a, b])
    expect(draws.filter((d) => d.meshes.length === 1)).toHaveLength(7)
    // One cell: the far one joins them.
    expect(planDecalDraws([a, b, far], facts, 0).find((d) => d.meshes.length > 1)?.meshes).toEqual([a, b, far])
  })

  it('keeps apart members of different reflection probes off the atlas', () => {
    const buffer = sharedBuffer(1)
    const node = new THREE.Group()
    const a = surface(buffer, 0, print())
    const b = surface(buffer, 0, print())
    ;(a.material.userData as Record<string, unknown>).__probe = {}
    ;(b.material.userData as Record<string, unknown>).__probe = {}
    node.add(a, b)
    expect(planDecalDraws([a, b], facts, 0).every((d) => d.meshes.length === 1)).toBe(true)
  })
})

describe('writeDecalRows', () => {
  it('writes the tint, the opacity, both layers, the probe slot and both uv transforms', () => {
    const buffer = sharedBuffer(1)
    const mesh = surface(buffer, 0, print({ color: [2, 1, 0.5], opacity: 0.75 }))
    ;(mesh.material.userData as Record<string, unknown>).__slot = 3
    const map = mesh.material.map as THREE.Texture
    const normalMap = mesh.material.normalMap as THREE.Texture
    map.offset.set(0.25, 0.5)
    normalMap.offset.set(0.1, 0.9)
    const data = new Float32Array(ROW_WIDTH * 4)
    const bucket = { data, members: [mesh], colorLayerOf: new Map([[map.source, 2]]), normalLayerOf: new Map([[normalMap.source, 1]]) }
    expect(writeDecalRows(bucket, facts)).toBe(true)
    expect([...data.slice(0, 4)]).toEqual([2, 1, 0.5, 2])
    expect([...data.slice(4, 8)]).toEqual([0.75, 1, 3, 0])
    const col = (base: number, expected: number[]) => { for (let k = 0; k < 3; k++) expect(Math.abs(data[base + k] - expected[k])).toBeLessThan(1e-6) }
    for (let c = 0; c < 3; c++) col(8 + 4 * c, [...map.matrix.elements.slice(3 * c, 3 * c + 3)])
    for (let c = 0; c < 3; c++) col(20 + 4 * c, [...normalMap.matrix.elements.slice(3 * c, 3 * c + 3)])
    expect(writeDecalRows(bucket, facts)).toBe(false)
    mesh.material.opacity = 0.5
    expect(writeDecalRows(bucket, facts)).toBe(true)
  })

  it('writes the identity as the uv transform of a print without a normal map', () => {
    const mesh = surface(sharedBuffer(1), 0, print({ normalMap: null }))
    const data = new Float32Array(ROW_WIDTH * 4)
    writeDecalRows({ data, members: [mesh], colorLayerOf: new Map(), normalLayerOf: new Map() }, facts)
    expect([...data.slice(20, 32)]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])
  })
})

describe('injectDecalRows', () => {
  it("rewrites three's standard (physical) shader at every line it replaces", () => {
    const shader = { vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader }
    expect(injectDecalRows(shader)).toBe(true)
    expect(shader.vertexShader).toContain('vMapUv = ( decalMapTransform * vec3( MAP_UV, 1 ) ).xy;')
    expect(shader.vertexShader).toContain('vNormalMapUv = ( decalNormalTransform * vec3( NORMALMAP_UV, 1 ) ).xy;')
    expect(shader.fragmentShader).toContain('#define PROBE_SLOT_OVERRIDE')
    expect(shader.fragmentShader).toContain('texture( uDecalNormal, vec3( vNormalMapUv, decalRow1.y ) )')
    expect(shader.fragmentShader).toContain('vec4 diffuseColor = vec4( decalRow0.rgb, decalRow1.x );')
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(shader.fragmentShader).not.toContain('#include <normal_fragment_maps>')
    expect(injectDecalRows({ vertexShader: 'void main() {}', fragmentShader: 'void main() {}' })).toBe(false)
  })
})

describe('batchDecalPrints', () => {
  function scene() {
    const buffer = sharedBuffer(3)
    const node = new THREE.Group()
    const shared = picture(4)
    const materials = [print({ map: shared, color: [2, 1, 0.5], opacity: 0.5 }), print({ map: shared }), print({ normalMap: picture() })]
    // Two prints on the same quad (overlapping), one 40 u away.
    const meshes = [surface(buffer, 0, materials[0]), surface(buffer, 0, materials[1]), surface(buffer, 2, materials[2])]
    node.add(...meshes)
    return { node, meshes }
  }

  it('draws the group as one mesh with every member\'s triangles; the switch restores the originals', () => {
    const { node, meshes } = scene()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const batches = batchDecalPrints(meshes, facts, 0)
    info.mockRestore()
    const merged = node.children.filter((o) => o.name === DECAL_BATCH_NAME) as THREE.Mesh[]
    expect(merged).toHaveLength(1)
    expect(batches.stats).toMatchObject({ surfaces: 3, merged: 3, meshes: 1, arrays: 2, overlaps: 1 })
    expect(merged[0].geometry.index?.count).toBe(18)
    expect([...(merged[0].geometry.getAttribute('decalRow').array as Float32Array)]).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2])
    // The merged material is blended like its members, and carries no mark.
    const material = merged[0].material as THREE.MeshStandardMaterial
    expect([material.transparent, material.depthWrite, material.flatShading, material.side, material.polygonOffset]).toEqual([true, false, true, THREE.DoubleSide, true])
    expect(decalCandidate(merged[0])).toBe(false)
    expect(meshes.every((m) => !m.visible && drawnBy(m) === merged[0])).toBe(true)
    expect(window.__it3dDecalBatches).toBe(batches)
    batches.enabled = false
    expect(merged[0].visible).toBe(false)
    expect(meshes.every((m) => m.visible)).toBe(true)
    batches.enabled = true
    expect(merged[0].visible).toBe(true)
    expect(meshes.every((m) => !m.visible)).toBe(true)
    batches.dispose()
    expect(node.children.some((o) => o.name === DECAL_BATCH_NAME)).toBe(false)
    expect(meshes.every((m) => m.visible && drawnBy(m) === null)).toBe(true)
    expect(window.__it3dDecalBatches).toBeUndefined()
  })

  it('reads its rows: tint, opacity and layers by image; rewritten at the next frame when a member changes', () => {
    const { node, meshes } = scene()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    batchDecalPrints(meshes, facts, 0)
    info.mockRestore()
    const merged = node.children.find((o) => o.name === DECAL_BATCH_NAME) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader }
    merged.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    const rows = shader.uniforms.uDecalRows.value as THREE.DataTexture
    const data = rows.image.data as unknown as Float32Array
    const row = (r: number) => [...data.slice(r * ROW_WIDTH * 4, r * ROW_WIDTH * 4 + 8)]
    // Members 0 and 1 share their color picture (layer 0); each has its own normal map.
    expect(row(0)).toEqual([2, 1, 0.5, 0, 0.5, 0, -1, 0])
    expect(row(1)).toEqual([1, 1, 1, 0, 1, 1, -1, 0])
    expect(row(2)).toEqual([1, 1, 1, 1, 1, 2, -1, 0])
    expect((shader.uniforms.uDecalMap.value as THREE.Texture).image.depth).toBe(2)
    expect((shader.uniforms.uDecalNormal.value as THREE.Texture).image.depth).toBe(3)
    const version = rows.version
    meshes[2].material.color.setRGB(0.25, 0, 0)
    const renderer = { info: { render: { frame: 7 } } } as unknown as THREE.WebGLRenderer
    merged.onBeforeRender(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), merged.geometry, merged.material, null as unknown as THREE.Group)
    expect(data[2 * ROW_WIDTH * 4]).toBe(0.25)
    expect(rows.version).toBe(version + 1)
  })

  it('keeps the members\' program key and grafts, and names the batch with its array count', () => {
    const buffer = sharedBuffer(1)
    const node = new THREE.Group()
    const meshes = [0, 1].map(() => {
      const m = print()
      // As mapModel prepares a decal print: guarded, then the baked light grafted (its key token).
      guardMaterial(m)
      const previous = m.customProgramCacheKey.bind(m)
      m.customProgramCacheKey = () => `${previous()}${BAKED_TOKEN}|lamps-false|probe-atlas2`
      return surface(buffer, 0, m)
    })
    node.add(...meshes)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const batches = batchDecalPrints(meshes, facts, 0)
    info.mockRestore()
    const merged = batches.meshes[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
    const key = merged.material.customProgramCacheKey()
    expect(key).toBe(meshes[0].material.customProgramCacheKey() + decalRowsToken(2))
    expect(key).toContain(BAKED_TOKEN)
    expect(key).toContain('|guard-specaa2')
    // The members' chain runs, then the rows: the guard's specular antialiasing and the row reads are both in.
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader }
    merged.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('specularAAKernel')
    expect(shader.fragmentShader).toContain('uniform highp sampler2DArray uDecalMap;')
    batches.dispose()
  })

  it('leaves a lone print, and a rebuild at another cell splits the group', () => {
    const buffer = sharedBuffer(2)
    const node = new THREE.Group()
    const meshes = [0, 1].map((q) => surface(buffer, q, print()))
    node.add(...meshes)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const batches = batchDecalPrints(meshes, facts, 0)
    expect(batches.stats).toMatchObject({ meshes: 1, overlaps: 0 })
    expect(batches.rebuild(16)).toMatchObject({ meshes: 0, merged: 0 })
    info.mockRestore()
    expect(meshes.every((m) => m.visible)).toBe(true)
    batches.dispose()
  })
})

describe('overlapPairs', () => {
  it('counts the member pairs whose boxes intersect', () => {
    const buffer = sharedBuffer(2)
    const meshes = [surface(buffer, 0, print()), surface(buffer, 0, print()), surface(buffer, 1, print())]
    expect(overlapPairs(meshes, new THREE.Matrix4())).toBe(1)
    expect(DECAL_PRINT_KEY in meshes[0].material.userData).toBe(true)
  })
})
