// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'

/** What a normalized integer of an attribute's array is divided by (three's `denormalize`); 0: not one of them. */
function divisor(array: ArrayLike<number>): number {
  if (array instanceof Uint8Array || array instanceof Uint8ClampedArray) return 255
  if (array instanceof Int8Array) return 127
  if (array instanceof Uint16Array) return 65535
  if (array instanceof Int16Array) return 32767
  if (array instanceof Uint32Array) return 4294967295
  if (array instanceof Int32Array) return 2147483647
  return 0
}

/**
 * exactBounds: the world box of every vertex under `object` as it stands, the box
 * `new THREE.Box3().setFromObject(object, true)` gives, read straight from the vertex arrays. Three's own
 * goes through a vector and a method per component: 56 ms a weapon, 2.5 s of a match's load for the 45 that
 * lie on the ground of one (Solitude, 2026-12-28). A mesh that bends (skinned, morphed) or repeats
 * (instanced) is left to three's.
 */
export function exactBounds(object: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(false, true)
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  const out = new THREE.Box3()
  object.traverse((o) => {
    const geometry = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
    if (geometry === undefined) return
    const position = geometry.getAttribute('position') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined
    const interleaved = (position as THREE.InterleavedBufferAttribute | undefined)?.isInterleavedBufferAttribute === true
    const array = interleaved ? (position as THREE.InterleavedBufferAttribute).data.array : (position as THREE.BufferAttribute | undefined)?.array
    const by = position?.normalized && array ? divisor(array) : 1
    if (!position || !array || by === 0 || (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh || geometry.morphAttributes.position) {
      const bare = o.children
      o.children = []
      try { out.union(new THREE.Box3().setFromObject(o, true)) } finally { o.children = bare }
      return
    }
    const stride = interleaved ? (position as THREE.InterleavedBufferAttribute).data.stride : position.itemSize
    const e = o.matrixWorld.elements
    for (let i = 0, at = interleaved ? (position as THREE.InterleavedBufferAttribute).offset : 0; i < position.count; i++, at += stride) {
      let x = array[at], y = array[at + 1], z = array[at + 2]
      if (by !== 1) { x = Math.max(x / by, -1); y = Math.max(y / by, -1); z = Math.max(z / by, -1) }
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12]
      const wy = e[1] * x + e[5] * y + e[9] * z + e[13]
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14]
      if (wx < minX) minX = wx
      if (wx > maxX) maxX = wx
      if (wy < minY) minY = wy
      if (wy > maxY) maxY = wy
      if (wz < minZ) minZ = wz
      if (wz > maxZ) maxZ = wz
    }
  })
  if (minX <= maxX) out.union(new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ)))
  return out
}
