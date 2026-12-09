// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { DECAL_PRINT_KEY } from './decalBatch3d'
import { overrideMaterial, overrideTargets, parseOverrideList, parseOverrideLook, placeOverrides, restoreOverrides } from './mapOverrides3d'
import { tagSurface } from './surfaceProbe3d'

/** A surface of game material `id`, drawn by `material`, as `loadMapModel` leaves it. */
function surface(id: string, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material)
  tagSurface(mesh, Object.assign(new THREE.MeshStandardMaterial(), { name: `mat_${id}` }), 0xc0b84a6a, 'structure')
  return mesh
}

/** The AXYS logo's stencil, as `decalStencilMaterial` builds it: tint color, stencil in alphaMap, no map. */
function stencil(): THREE.MeshStandardMaterial {
  const alpha = new THREE.Texture()
  alpha.channel = 1
  alpha.offset.set(0.25, 0.5)
  alpha.repeat.set(2, 3)
  return new THREE.MeshStandardMaterial({ color: 0x4f8fc0, alphaMap: alpha, transparent: true, depthWrite: false, opacity: 0.9 })
}

describe('mapOverrides3d', () => {
  it('parses the folder list, keeping only 8-hex ids', () => {
    const list = parseOverrideList({ png: ['678c4f0a', 'ABCDEF01', 'nope', 12], json: ['678c4f0a'] })
    expect([...list.png]).toEqual(['678c4f0a', 'abcdef01'])
    expect([...list.json]).toEqual(['678c4f0a'])
    expect(parseOverrideList(null).png.size).toBe(0)
  })

  it('parses a tint and opacity, null without either', () => {
    expect(parseOverrideLook({ tint: [0.1, 0.2, 0.3], opacity: 2 })).toEqual({ tint: [0.1, 0.2, 0.3], opacity: 1 })
    expect(parseOverrideLook({ tint: [0.1, 0.2] })).toBeNull()
    expect(parseOverrideLook('x')).toBeNull()
  })

  it('matches surfaces by their game material id', () => {
    const root = new THREE.Group()
    const logo = surface('678c4f0a', stencil())
    const wall = surface('11111111', new THREE.MeshStandardMaterial())
    root.add(logo, wall)
    const targets = overrideTargets(root, { png: new Set(['678c4f0a']), json: new Set() })
    expect([...targets.keys()]).toEqual(['678c4f0a'])
    expect(targets.get('678c4f0a')).toEqual([logo])
  })

  it('puts the PNG where a stencil had its alphaMap, with its sampling, and the json tint', () => {
    const original = stencil()
    const picture = new THREE.Texture()
    const m = overrideMaterial(original, picture, { tint: [0.0529, 0.1714, 0.2918] })!
    expect(m.map).toBe(picture)
    expect(m.alphaMap).toBeNull()
    expect(m.transparent).toBe(true)
    expect(m.opacity).toBe(0.9)
    expect(picture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(picture.flipY).toBe(false)
    expect(picture.channel).toBe(1)
    expect(picture.offset.toArray()).toEqual([0.25, 0.5])
    expect(picture.repeat.toArray()).toEqual([2, 3])
    expect(m.color.r).toBeCloseTo(0.0529, 4)
    expect(m.color.b).toBeCloseTo(0.2918, 4)
    // The original is untouched.
    expect(original.map).toBeNull()
    expect(original.alphaMap).not.toBeNull()
  })

  it('takes a decal print out of the decal batch', () => {
    const print = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), transparent: true })
    print.userData[DECAL_PRINT_KEY] = true
    const m = overrideMaterial(print, new THREE.Texture(), null)!
    expect(m.userData[DECAL_PRINT_KEY]).toBeUndefined()
    expect(print.userData[DECAL_PRINT_KEY]).toBe(true)
  })

  it('places one copy per original, and a restore brings the original back', () => {
    const root = new THREE.Group()
    const original = stencil()
    const a = surface('678c4f0a', original)
    const b = surface('678c4f0a', original)
    root.add(a, b)
    const list = { png: new Set(['678c4f0a']), json: new Set<string>() }
    const matched = placeOverrides(root, list, new Map([['678c4f0a', new THREE.Texture()]]), new Map())
    expect(matched).toEqual(['678c4f0a'])
    expect(a.material).not.toBe(original)
    expect(a.material).toBe(b.material)
    restoreOverrides(root)
    expect(a.material).toBe(original)
    expect(b.material).toBe(original)
    // A second load with the PNG gone: nothing is placed, the original stays.
    expect(placeOverrides(root, { png: new Set(), json: new Set() }, new Map(), new Map())).toEqual([])
    expect(a.material).toBe(original)
  })
})
