// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { LAYER_VIEW_APPLY, LAYER_VIEW_APPLY_UNLIT, layerViewApply } from './layerView3d'

describe('layerViewApply', () => {
  it('gives a lit shader the normals view', () => {
    expect(layerViewApply(THREE.ShaderLib.physical.fragmentShader)).toBe(LAYER_VIEW_APPLY)
    expect(LAYER_VIEW_APPLY).toContain('normalize(normal)')
  })

  it('never reads `normal` in the basic shader, which declares none', () => {
    // The unlit glows and signs: with the lit chunk their fragment did not compile and they drew nothing.
    expect(layerViewApply(THREE.ShaderLib.basic.fragmentShader)).toBe(LAYER_VIEW_APPLY_UNLIT)
    expect(LAYER_VIEW_APPLY_UNLIT).not.toMatch(/\bnormal\b/)
  })
})
