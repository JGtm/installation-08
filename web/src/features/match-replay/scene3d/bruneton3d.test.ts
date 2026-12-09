// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { precomputeBruneton } from './bruneton3d'

/** A renderer stand-in: precomputeBruneton only sets targets and draws. */
function fakeRenderer(): THREE.WebGLRenderer {
  let target: THREE.WebGLRenderTarget | null = null
  return {
    autoClear: true,
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { target = t },
    render: () => {},
  } as unknown as THREE.WebGLRenderer
}

describe('precomputeBruneton', () => {
  it('keeps the in-scatter table half-float and linearly sampled (three drops a 3D target\'s options)', () => {
    const tables = precomputeBruneton(fakeRenderer(), { density: 0, ozone: 1, wavelengthVariance: [0, 0, 0] })
    expect(tables.inscatter.type).toBe(THREE.HalfFloatType)
    expect(tables.inscatter.minFilter).toBe(THREE.LinearFilter)
    expect(tables.inscatter.magFilter).toBe(THREE.LinearFilter)
    expect(tables.transmittance.type).toBe(THREE.HalfFloatType)
    tables.dispose()
  })
})
