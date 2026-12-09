// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * batchedColorTexture3d.ts — a workaround for three r170 (not a change to three): its renderer
 * decides a BatchedMesh's program from `object._colorsTexture !== null` (WebGLPrograms
 * `getParameters`, `batchingColor`) but asks again at every draw with `object.colorTexture`
 * (WebGLRenderer `setProgram`, three/src/renderers/WebGLRenderer.js:1861), a field BatchedMesh does
 * not have. `undefined !== null`, so every batch without instance colors re-ran `getProgram` at
 * every draw: `getParameters` and its joined cache key, to land on the program it already had
 * (2026-12-04, `theater.mjs logpoint` on Streets: the layer batches and their depth-prepass
 * siblings, about 60% of all re-runs and 11% of the page's allocation with the other causes).
 *
 * `colorTexture` on BatchedMesh's prototype reads `_colorsTexture`, so the two answers agree: null
 * until `setColorAt` makes the texture, then the texture (the program change three wants then). The
 * program a draw gets is the same as before, so nothing drawn changes. Installed once, when a module
 * that makes BatchedMeshes loads (`layerBatch3d`, `depthPrepass3d`). A three whose BatchedMesh
 * defines `colorTexture` itself is left alone; drop this file on the upgrade that fixes the check.
 */
import * as THREE from 'three'

export function installBatchedColorTexture(): void {
  const proto = THREE.BatchedMesh.prototype as unknown as Record<string, unknown>
  if (Object.prototype.hasOwnProperty.call(proto, 'colorTexture')) return
  Object.defineProperty(proto, 'colorTexture', {
    configurable: true,
    get(this: { _colorsTexture?: THREE.DataTexture | null }) {
      return this._colorsTexture ?? null
    },
  })
}

installBatchedColorTexture()
