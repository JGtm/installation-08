// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * normalPack3d.ts — a float vertex normal stored as 8-bit normalized integers (12 bytes a vertex
 * down to 3), the one packing the map's normals get (`mapModel.packNormals` over the GLB's scene,
 * `plantBatch3d` over the instanced nodes' level meshes, which the scene does not hold).
 */
import * as THREE from 'three'

/** packedNormal: `n`'s floats as 8-bit normalized integers (round(v x 127), clamped to +-127). */
export function packedNormal(n: THREE.BufferAttribute): THREE.BufferAttribute {
  const src = n.array as Float32Array
  const bytes = new Int8Array(src.length)
  for (let i = 0; i < src.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round(src[i] * 127)))
  return new THREE.BufferAttribute(bytes, 3, true)
}

/** isPackable: a flat float normal (interleaved or integer ones are left as they are). */
export function isPackable(n: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined): n is THREE.BufferAttribute {
  return !!n && !(n as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && (n as THREE.BufferAttribute).array instanceof Float32Array
}
