// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * indexRelease3d.ts — A DRAW-ONLY INDEX LEAVES THE CPU ONCE IT IS ON THE GPU.
 *
 * The map's merged draws (`layeredBatch3d`), its shadow meshes (`shadowProxy3d`) and its back
 * faces (`backFaces3d`) each own a new index array, concatenated from their surfaces' indexes, and
 * share those surfaces' vertices. They answer no ray and nothing reads their index after it is
 * built, yet three keeps the array after uploading it: about 245 MB on Live Fire (rc.7, `theater.mjs
 * heap geometry`, 2026-12-08). `releaseIndexAfterUpload` empties it in three's upload callback
 * (`BufferAttribute.onUpload`); the attribute keeps its `count`, which is all a draw reads.
 *
 * The GPU buffer lives as long as the geometry: a merged draw is disposed at the match's close and
 * built again at the next open, the shadow meshes and back faces live with the cached map, and a
 * lost context reloads the page (`gpuRecovery3d`). Were a released index ever uploaded again (its
 * geometry disposed while still drawn), it would draw nothing: that upload is logged and counted on
 * `window.__it3dIndexReuploads`, which must stay 0.
 */
import type * as THREE from 'three'

/** Released indexes uploaded again (should stay 0). */
export const indexReuploads = { count: 0 }
if (typeof window !== 'undefined') (window as unknown as { __it3dIndexReuploads?: typeof indexReuploads }).__it3dIndexReuploads = indexReuploads

/** releaseIndexAfterUpload: the geometry's index array is emptied once three has uploaded it. */
export function releaseIndexAfterUpload(geometry: THREE.BufferGeometry): void {
  const index = geometry.index
  if (!index) return
  let released = false
  index.onUpload(function (this: THREE.BufferAttribute) {
    if (released) {
      indexReuploads.count++
      console.warn(`3D replay: a released draw index was uploaded again (${geometry.name || 'unnamed'}, ${this.count} entries); it draws nothing`)
      return
    }
    released = true
    const Typed = this.array.constructor as new (n: number) => THREE.TypedArray
    this.array = new Typed(0)
  })
}
