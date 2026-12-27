// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'

import { cloneShared } from './ktx2Textures3d'
import { TextureArrayStore, arrayKeyOf, roomAfterSettle, settledDepth } from './textureArrayStore3d'

/** A decoded map: RGBA bytes, as a DataTexture holds them. */
function decoded(w: number, h: number, setup: (t: THREE.DataTexture) => void = () => {}): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h)
  setup(t)
  return t
}

/** A GPU-compressed map (BC7) with `levels` levels. */
function compressed(w: number, h: number, levels: number): THREE.CompressedTexture {
  const mips = Array.from({ length: levels }, (_, i) => ({ data: new Uint8Array(16), width: Math.max(1, w >> i), height: Math.max(1, h >> i) }))
  const t = new THREE.CompressedTexture(mips, w, h, THREE.RGBA_BPTC_Format)
  t.minFilter = THREE.LinearMipmapLinearFilter
  return t
}

/** A renderer stand-in recording the GL calls a flush makes. */
function fakeRenderer() {
  const gl = {
    TEXTURE_2D_ARRAY: 0x8c1a, UNPACK_FLIP_Y_WEBGL: 1, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 2, UNPACK_ALIGNMENT: 3,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 4, NONE: 0, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
    pixelStorei: vi.fn(), texSubImage3D: vi.fn(), compressedTexSubImage3D: vi.fn(), generateMipmap: vi.fn(),
  }
  const props = new Map<THREE.Texture, { __webglTexture?: object }>()
  const renderer = {
    getContext: () => gl,
    initTexture: vi.fn((t: THREE.Texture) => { if (!props.has(t)) props.set(t, { __webglTexture: {} }) }),
    properties: { get: (t: THREE.Texture) => props.get(t) ?? {} },
    state: { bindTexture: vi.fn(), unbindTexture: vi.fn() },
    extensions: { get: () => ({ COMPRESSED_RGBA_BPTC_UNORM_EXT: 0x8e8c, COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT: 0x8e8d }), has: () => true },
  }
  return { gl, renderer: renderer as unknown as THREE.WebGLRenderer, raw: renderer }
}

describe('arrayKeyOf', () => {
  it('groups by size, format, levels and every sampling setting', () => {
    const a = decoded(8, 8)
    expect(arrayKeyOf(a)).toBe(arrayKeyOf(decoded(8, 8)))
    expect(arrayKeyOf(decoded(8, 4))).not.toBe(arrayKeyOf(a))
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.wrapS = THREE.RepeatWrapping }))).not.toBe(arrayKeyOf(a))
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.colorSpace = THREE.SRGBColorSpace }))).not.toBe(arrayKeyOf(a))
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.anisotropy = 4 }))).not.toBe(arrayKeyOf(a))
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true }))).not.toBe(arrayKeyOf(a))
    expect(arrayKeyOf(compressed(4, 4, 3))).toBe(arrayKeyOf(compressed(4, 4, 3)))
    expect(arrayKeyOf(compressed(4, 4, 2))).not.toBe(arrayKeyOf(compressed(4, 4, 3)))
  })

  it('refuses what cannot be copied exactly', () => {
    expect(arrayKeyOf(new THREE.Texture())).toBeNull() // no pixels
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.format = THREE.RGFormat }))).toBeNull()
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.flipY = true }))).toBeNull() // typed pixels cannot flip in 3D
    expect(arrayKeyOf(decoded(8, 8, (t) => { t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = false }))).toBeNull()
    const dropped = compressed(4, 4, 2)
    ;(dropped.mipmaps![1] as THREE.CompressedTextureMipmap).data = new Uint8Array(0)
    expect(arrayKeyOf(dropped)).toBeNull() // its levels left the CPU
    expect(arrayKeyOf(new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1))).toBeNull()
  })
})

describe('TextureArrayStore', () => {
  it('places each texture once, layer after layer in its group', () => {
    const store = new TextureArrayStore()
    const a = decoded(8, 8)
    const b = decoded(8, 8)
    const c = decoded(8, 4)
    const pa = store.place(a)
    const pb = store.place(b)
    const pc = store.place(c)
    expect(pa?.group).toBe(pb?.group)
    expect([pa?.layer, pb?.layer]).toEqual([0, 1])
    expect(pc?.group).not.toBe(pa?.group)
    expect(pc?.layer).toBe(0)
    expect(store.place(a)).toBe(pa)
    expect(store.place(new THREE.Texture())).toBeNull()
    expect([store.arrayCount, store.layerCount]).toEqual([2, 3])
  })

  it('gives a picture several textures show one layer, and another where they sample it differently', () => {
    const store = new TextureArrayStore()
    const picture = compressed(4, 4, 3)
    const first = store.place(cloneShared(picture))
    expect(store.place(cloneShared(picture))).toBe(first)
    const tiled = () => { const t = cloneShared(picture); t.wrapS = THREE.RepeatWrapping; return t }
    const other = store.place(tiled())
    expect(other?.group).not.toBe(first?.group)
    expect(store.place(tiled())).toBe(other)
    expect(store.place(cloneShared(picture))).toBe(first)
    // Another image of the same kind takes the next layer.
    expect(store.place(compressed(4, 4, 3))?.layer).toBe(1)
    expect(store.layerCount).toBe(3)
  })

  it('the array carries its sources\' settings and is allocated with nothing transferred', () => {
    const store = new TextureArrayStore()
    const t = decoded(8, 8, (x) => { x.wrapS = THREE.RepeatWrapping; x.minFilter = THREE.LinearMipmapLinearFilter; x.generateMipmaps = true; x.anisotropy = 8; x.colorSpace = THREE.SRGBColorSpace })
    const array = store.place(t)?.group.uniform.value as THREE.DataArrayTexture
    expect(array.isDataArrayTexture).toBe(true)
    expect([array.wrapS, array.minFilter, array.generateMipmaps, array.anisotropy, array.colorSpace]).toEqual([THREE.RepeatWrapping, THREE.LinearMipmapLinearFilter, true, 8, THREE.SRGBColorSpace])
    expect([array.image.width, array.image.height]).toEqual([8, 8])
    expect(array.source.dataReady).toBe(false)
    const c = store.place(compressed(4, 4, 3))?.group.uniform.value as THREE.CompressedArrayTexture
    expect(c.isCompressedArrayTexture).toBe(true)
    expect(c.format).toBe(THREE.RGBA_BPTC_Format)
    expect(c.mipmaps).toHaveLength(3)
    expect(c.generateMipmaps).toBe(false)
  })

  it('grows by reallocation: the shared uniform takes the new array, every layer is copied again', () => {
    const store = new TextureArrayStore()
    const textures = Array.from({ length: 5 }, () => decoded(8, 8))
    const first = store.place(textures[0])
    const group = first!.group
    const before = group.uniform.value
    const dispose = vi.spyOn(before, 'dispose')
    const { renderer, gl } = fakeRenderer()
    for (const t of textures.slice(1, 4)) store.place(t)
    store.flush(renderer)
    expect(gl.texSubImage3D).toHaveBeenCalledTimes(4)
    store.place(textures[4])
    expect(group.uniform.value).not.toBe(before)
    expect(group.depth).toBe(8)
    expect(dispose).toHaveBeenCalled()
    gl.texSubImage3D.mockClear()
    store.flush(renderer)
    expect(gl.texSubImage3D.mock.calls.map((c) => c[4])).toEqual([0, 1, 2, 3, 4])
  })

  it('settle sizes each array to its layers and a quarter more and copies them; past it, a full array opens a small new one and only that is copied', () => {
    expect([settledDepth(5), settledDepth(206), roomAfterSettle(9), roomAfterSettle(258)]).toEqual([9, 258, 4, 65])
    const store = new TextureArrayStore()
    const textures = Array.from({ length: 10 }, () => decoded(8, 8))
    for (const t of textures.slice(0, 5)) store.place(t)
    const group = store.place(textures[0])!.group
    expect(group.depth).toBe(8)
    const { renderer, gl } = fakeRenderer()
    store.settle(renderer)
    expect(group.depth).toBe(9)
    expect(gl.texSubImage3D.mock.calls.map((c) => c[4])).toEqual([0, 1, 2, 3, 4])
    const settled = group.uniform.value
    const dispose = vi.spyOn(settled, 'dispose')
    for (const t of textures.slice(5, 9)) store.place(t)
    gl.texSubImage3D.mockClear()
    store.flush(renderer)
    expect(gl.texSubImage3D.mock.calls.map((c) => c[4])).toEqual([5, 6, 7, 8])
    expect(group.uniform.value).toBe(settled)
    // Full: the next texture of the key opens a new array, the old one stays as it is.
    const opened = store.place(textures[9])!
    expect(opened.group).not.toBe(group)
    expect([opened.group.key, opened.group.depth, opened.layer]).toEqual([group.key, 4, 0])
    expect(group.uniform.value).toBe(settled)
    expect(dispose).not.toHaveBeenCalled()
    gl.texSubImage3D.mockClear()
    store.flush(renderer)
    expect(gl.texSubImage3D.mock.calls.map((c) => c[4])).toEqual([0])
  })

  it('settle shrinks an array that grew past its room during the load', () => {
    const store = new TextureArrayStore()
    const textures = Array.from({ length: 17 }, () => decoded(8, 8))
    for (const t of textures) store.place(t)
    const group = store.place(textures[0])!.group
    expect(group.depth).toBe(32)
    store.settle(fakeRenderer().renderer)
    expect(group.depth).toBe(settledDepth(17))
  })

  it('flush copies only the layers not yet copied, generating levels for a mipmapped array; a no-op otherwise', () => {
    const store = new TextureArrayStore()
    const mip = (x: THREE.DataTexture) => { x.minFilter = THREE.LinearMipmapLinearFilter; x.generateMipmaps = true }
    store.place(decoded(8, 8, mip))
    const { renderer, gl, raw } = fakeRenderer()
    expect(store.dirty).toBe(true)
    store.flush(renderer)
    expect(store.dirty).toBe(false)
    expect(gl.texSubImage3D).toHaveBeenCalledTimes(1)
    expect(gl.texSubImage3D.mock.calls[0].slice(0, 8)).toEqual([gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 8, 8, 1])
    expect(gl.generateMipmap).toHaveBeenCalledWith(gl.TEXTURE_2D_ARRAY)
    expect(gl.pixelStorei).toHaveBeenCalledWith(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    store.flush(renderer)
    expect(gl.texSubImage3D).toHaveBeenCalledTimes(1)
    store.place(decoded(8, 8, mip))
    store.flush(renderer)
    expect(gl.texSubImage3D).toHaveBeenCalledTimes(2)
    expect(gl.texSubImage3D.mock.calls[1][4]).toBe(1)
    expect(raw.state.unbindTexture).toHaveBeenCalled()
  })

  it('a compressed layer is copied level by level from its own levels', () => {
    const store = new TextureArrayStore()
    const t = compressed(4, 4, 3)
    store.place(t)
    store.place(compressed(4, 4, 3))
    const { renderer, gl } = fakeRenderer()
    store.flush(renderer)
    expect(gl.compressedTexSubImage3D).toHaveBeenCalledTimes(6)
    const firstLayer = gl.compressedTexSubImage3D.mock.calls.filter((c) => c[4] === 0)
    expect(firstLayer.map((c) => [c[1], c[5], c[6]])).toEqual([[0, 4, 4], [1, 2, 2], [2, 1, 1]])
    expect(firstLayer[0][8]).toBe(0x8e8c)
    expect(firstLayer[1][9]).toBe((t.mipmaps![1] as THREE.CompressedTextureMipmap).data)
    expect(gl.generateMipmap).not.toHaveBeenCalled()
  })

  it('an array the GPU gives no handle is marked broken, its readers fall back', () => {
    const store = new TextureArrayStore()
    const place = store.place(decoded(8, 8))
    const { renderer, raw } = fakeRenderer()
    raw.initTexture.mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    store.flush(renderer)
    expect(place?.group.broken).toBe(true)
    warn.mockRestore()
  })
})
