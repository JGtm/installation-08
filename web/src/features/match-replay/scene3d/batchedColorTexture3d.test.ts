// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { installBatchedColorTexture } from './batchedColorTexture3d'

type WithColors = THREE.BatchedMesh & { colorTexture: THREE.DataTexture | null; _colorsTexture: THREE.DataTexture | null }

/**
 * The renderer's per-draw test (three r170 WebGLRenderer `setProgram`): with the program built
 * without instance colors (`batchingColor` false, from `_colorsTexture`), a change is asked for when
 * `colorTexture !== null`.
 */
const asksForChange = (mesh: WithColors, batchingColor: boolean) =>
  (batchingColor === true && mesh.colorTexture === null) || (batchingColor === false && mesh.colorTexture !== null)

describe('batchedColorTexture3d (three r170 BatchedMesh colorTexture workaround)', () => {
  it('a batch without instance colors no longer asks for a program change at every draw', () => {
    installBatchedColorTexture()
    const mesh = new THREE.BatchedMesh(2, 8, 8, new THREE.MeshBasicMaterial()) as WithColors
    expect(mesh._colorsTexture).toBeNull()
    expect(mesh.colorTexture).toBeNull()
    expect(asksForChange(mesh, false)).toBe(false)
  })

  it('a batch that gains instance colors asks for the colored program, as three means it to', () => {
    // A box is 24 vertices and 36 indices.
    const mesh = new THREE.BatchedMesh(2, 64, 64, new THREE.MeshBasicMaterial()) as WithColors
    const geometry = mesh.addGeometry(new THREE.BoxGeometry())
    mesh.setColorAt(mesh.addInstance(geometry), new THREE.Color(1, 0, 0))
    expect(mesh.colorTexture).toBe(mesh._colorsTexture)
    expect(mesh.colorTexture).not.toBeNull()
    expect(asksForChange(mesh, false)).toBe(true)
    expect(asksForChange(mesh, true)).toBe(false)
  })

  it('installs once, and reads each mesh its own texture', () => {
    installBatchedColorTexture()
    const a = new THREE.BatchedMesh(1, 4, 4) as WithColors
    const b = new THREE.BatchedMesh(1, 4, 4) as WithColors
    b._colorsTexture = new THREE.DataTexture()
    expect(a.colorTexture).toBeNull()
    expect(b.colorTexture).toBe(b._colorsTexture)
  })
})
