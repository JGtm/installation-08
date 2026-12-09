// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/** indexRelease3d: a draw-only index empties after its upload, keeps its count, and a second upload is counted. */
import * as THREE from 'three'
import { expect, it, vi } from 'vitest'

import { indexReuploads, releaseIndexAfterUpload } from './indexRelease3d'

it('empties the index array after the upload, keeps its count and type, and counts a second upload', () => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3))
  g.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1))
  releaseIndexAfterUpload(g)
  const index = g.index!
  expect(index.array.length).toBe(3)
  // What three's WebGLAttributes does right after bufferData.
  index.onUploadCallback()
  expect(index.array.length).toBe(0)
  expect(index.array).toBeInstanceOf(Uint32Array)
  expect(index.count).toBe(3)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const before = indexReuploads.count
  index.onUploadCallback()
  expect(indexReuploads.count).toBe(before + 1)
  warn.mockRestore()
})

it('leaves a geometry without an index alone', () => {
  const g = new THREE.BufferGeometry()
  releaseIndexAfterUpload(g)
  expect(g.index).toBeNull()
})
