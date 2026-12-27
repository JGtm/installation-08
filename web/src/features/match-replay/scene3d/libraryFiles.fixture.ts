// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** Library files as the server builds them, for tests: an image in the game's own blocks, and a GLB
 *  of one painted surface that names its images as files beside it. */

/** The KTX2 vkFormats himap's blocs_bc.go writes. */
export const VK_BC5_SNORM = 142
export const VK_BC7_UNORM = 145
export const VK_BC7_SRGB = 146

/** bcFile: a KTX2 file as himap's blocs_bc.go writes it: `vk`, a `size` square, levels down to 1, smallest first in the file. */
export function bcFile(vk: number, size: number): ArrayBuffer {
  const levels = Math.log2(size) + 1
  const sizes = Array.from({ length: levels }, (_, i) => Math.max(1, Math.ceil((size >> i) / 4)) ** 2 * 16)
  const offsets: number[] = []
  let pos = 80 + 24 * levels + 64
  for (let i = levels - 1; i >= 0; i--) {
    offsets[i] = pos
    pos += sizes[i]
  }
  const bytes = new ArrayBuffer(pos)
  const v = new DataView(bytes)
  new Uint8Array(bytes).set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a])
  v.setUint32(12, vk, true)
  v.setUint32(20, size, true)
  v.setUint32(24, size, true)
  v.setUint32(40, levels, true)
  for (let i = 0; i < levels; i++) {
    v.setBigUint64(80 + 24 * i, BigInt(offsets[i]), true)
    v.setBigUint64(88 + 24 * i, BigInt(sizes[i]), true)
    new Uint8Array(bytes, offsets[i], sizes[i]).fill(i + 1)
  }
  return bytes
}

/**
 * rawSurfaceGlb: one square, `piece`, whose material is a painted surface (`extras.surfaceBrute`):
 * its color image, its first mask and its normal map are the files named here.
 */
export function rawSurfaceGlb(images: { asg: string; mask0: string; normal: string }): ArrayBuffer {
  const bin = new ArrayBuffer(48 + 32 + 12)
  new Float32Array(bin, 0, 12).set([-1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1])
  new Float32Array(bin, 48, 8).set([0, 0, 1, 0, 1, 1, 0, 1])
  new Uint16Array(bin, 80, 6).set([0, 2, 1, 0, 3, 2])
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_texture_basisu'],
    extensionsRequired: ['KHR_texture_basisu'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'piece', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ name: 'surface', extras: { surfaceBrute: { asg: 0, masque0: 1, masque1: -1 } }, normalTexture: { index: 2 } }],
    textures: [0, 1, 2].map((source) => ({ extensions: { KHR_texture_basisu: { source } } })),
    images: [images.asg, images.mask0, images.normal].map((uri) => ({ uri, mimeType: 'image/ktx2' })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48, target: 34962 },
      { buffer: 0, byteOffset: 48, byteLength: 32, target: 34962 },
      { buffer: 0, byteOffset: 80, byteLength: 12, target: 34963 },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(text.length / 4) * 4
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + bin.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, out.length, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + jsonLength)
  out.set(text, 20)
  const binAt = 20 + jsonLength
  view.setUint32(binAt, bin.byteLength, true)
  view.setUint32(binAt + 4, 0x004e4942, true)
  out.set(new Uint8Array(bin), binAt + 8)
  return out.buffer
}
