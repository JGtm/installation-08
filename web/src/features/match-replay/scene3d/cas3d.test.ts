// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { CasPass, casSharpness, isSharpening, SHARPENING_DEFAULT } from './cas3d'
import { buildPostFx } from './postFx3d'

describe('cas3d — the sharpening strength', () => {
  it('reads the setting as cas_sharpness = setting / 100 (the default 60 gives the registered 0.6)', () => {
    expect(casSharpness(SHARPENING_DEFAULT)).toBeCloseTo(0.6)
    expect(casSharpness(100)).toBe(1)
    expect(casSharpness(0)).toBe(0)
    expect(casSharpness(150)).toBe(1)
  })
  it('doubles at the last progressive step (cas_progressiveMultiply 2)', () => {
    expect(casSharpness(60, 19)).toBeCloseTo(1.2)
  })
  it('accepts 0 to 100 only', () => {
    expect(isSharpening(0)).toBe(true)
    expect(isSharpening(100)).toBe(true)
    expect(isSharpening(-5)).toBe(false)
    expect(isSharpening(Number.NaN)).toBe(false)
  })
})

describe('cas3d — its place in the chain', () => {
  it('sits after the grade and before SMAA, out of the chain until a TAA frame', () => {
    const fx = buildPostFx({ getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer, new THREE.Scene(), new THREE.PerspectiveCamera())
    try {
      const passes = fx.composer.passes
      expect(fx.cas).toBeInstanceOf(CasPass)
      expect(passes.indexOf(fx.cas)).toBe(passes.indexOf(fx.grade) + 1)
      expect(passes.indexOf(fx.smaa)).toBe(passes.indexOf(fx.cas) + 1)
      expect(fx.cas.enabled).toBe(false)
      fx.cas.setSharpening(100)
      expect(fx.cas.sharpness).toBe(1)
    } finally {
      fx.dispose()
    }
  })
})
