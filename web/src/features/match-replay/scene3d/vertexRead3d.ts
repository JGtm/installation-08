// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * vertexRead3d.ts — READING A MAP'S VERTEX POSITIONS STRAIGHT FROM THEIR ARRAY.
 *
 * The map's surfaces share vertex buffers of millions of vertices, and a few passes read every
 * vertex an index references (`tightenBounds`, `splitByProbe`). Through three's accessors
 * (`getX`, `getY`, `getZ`, `fromBufferAttribute`), each coordinate is a method call with a
 * normalization test. For a float32 attribute that is not normalized, those accessors return the
 * array element as is: the passes read the element directly and get the same numbers.
 */
import type * as THREE from 'three'

/** A float32 position attribute's storage: vertex `i`'s x is `array[i * stride + offset]`, y and z follow. */
export interface Float32Positions {
  array: Float32Array
  stride: number
  offset: number
}

/**
 * float32Positions: the attribute's storage when its accessors return the array elements unchanged
 * (float32, not normalized, plain or interleaved); null otherwise (normalized or quantized integers,
 * half floats), which the caller reads through the accessors.
 */
export function float32Positions(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Positions | null {
  if (attribute.normalized) return null
  if ((attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
    const interleaved = attribute as THREE.InterleavedBufferAttribute
    const array = interleaved.data.array
    return array instanceof Float32Array ? { array, stride: interleaved.data.stride, offset: interleaved.offset } : null
  }
  const plain = attribute as THREE.BufferAttribute
  return plain.array instanceof Float32Array ? { array: plain.array, stride: plain.itemSize, offset: 0 } : null
}

/**
 * plainIndex: the index's element array when `getX` returns its elements unchanged (one component,
 * not normalized, the case of every glTF index); null otherwise.
 */
export function plainIndex(index: THREE.BufferAttribute): ArrayLike<number> | null {
  return index.itemSize === 1 && !index.normalized ? index.array : null
}
